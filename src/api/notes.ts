// src/api/notes.ts
// /api/v1/notes (spec 6).

import { Hono, type Context } from "hono";
import { createMiddleware } from "hono/factory";
import { noteCipher } from "../db/crypto";
import { deleteNote, listNotes, readNote, setColor, type Store } from "../db/notes";
import { saveNote, type SaveResult } from "../db/save";
import { loadSettings } from "../db/settings";
import { requireCredential } from "../http/auth";
import { clientId } from "../http/client";
import type { AppEnv } from "../http/env";
import { json, methodNotAllowed } from "../http/json";
import type { Settings } from "../settings";
import { hashTag, matches } from "./etag";
import { parseColor, parseObject, parseSave, validUid } from "./input";
import { pollSeconds } from "./poll";
import { trackPresence } from "./presence";

const store = (env: Env): Store => ({ db: env.DB, cipher: noteCipher(env) });

const invalid = (field: string) => json({ error: `invalid ${field}` }, 422);
const noSuchNote = () => json({ error: "no such note" }, 404);
const noteDeleted = () => json({ error: "note deleted" }, 410);

/** The reply to a write over the account's day. */
function dailyLimit(): Response {
  const reply = json({ error: "daily limit reached" }, 429);
  reply.headers.set("Retry-After", "3600");
  return reply;
}

type Refusal = Extract<SaveResult, { ok: false }>["reason"];

const REFUSALS: Record<Exclude<Refusal, "daily-limit" | "no-such-note">, [number, string]> = {
  "too-long": [413, "note too long"],
  "storage-full": [413, "account storage full"],
  "note-limit": [409, "note limit reached"],
  "too-many-deleted": [409, "too many deleted notes"],
};

/** The reply to a save that stored nothing because it may not. */
function refused(reason: Refusal): Response {
  if (reason === "daily-limit") return dailyLimit();
  if (reason === "no-such-note") return noSuchNote();
  const [status, error] = REFUSALS[reason];
  return json({ error }, status);
}

/** A read's reply: 200 with the body or 304 without, both with the tag and the poll interval. */
function readReply(body: string | null, tag: string, seconds: number): Response {
  const headers: Record<string, string> = {
    "Cache-Control": "no-store",
    ETag: tag,
    "X-Content-Type-Options": "nosniff",
    "X-Poll-Seconds": String(seconds),
  };
  if (body !== null) headers["Content-Type"] = "application/json";
  return new Response(body, { status: body === null ? 304 : 200, headers });
}

/** What the app is told in the list reply (spec 8.3). */
const forClients = ({ max_notes, max_note_chars, latest_app, min_app, notice }: Settings) => ({
  max_notes,
  max_note_chars,
  latest_app: latest_app || null,
  min_app: min_app || null,
  notice,
});

/** PUT and PATCH carry JSON. */
const requireJson = createMiddleware<AppEnv>(async (c, next) => {
  const type = c.req.header("Content-Type")?.split(";")[0]?.trim().toLowerCase();
  if (type !== "application/json") return json({ error: "content type must be application/json" }, 415);
  await next();
});

/** Checks the uid of the path: the app uses it in file names. */
const requireUid = createMiddleware<AppEnv>(async (c, next) => {
  if (!validUid(c.req.param("uid") ?? "")) return invalid("uid");
  await next();
});

const uidOf = (c: Context<AppEnv>) => c.req.param("uid")!;

export const notes = new Hono<AppEnv>();

notes.get("/", requireCredential, trackPresence, async (c) => {
  const account = c.get("account");
  const settings = await loadSettings(c.env.DB);
  const list = await listNotes(account, store(c.env));
  const body = JSON.stringify({ account, client: forClients(settings), notes: list.notes });
  const tag = await hashTag(body);
  const seconds = pollSeconds(list.presence, clientId(c.req.header("X-Client")), settings, new Date());
  return readReply(matches(c.req.header("If-None-Match"), tag) ? null : body, tag, seconds);
});

notes.all("/", methodNotAllowed("GET, HEAD"));

notes.get("/:uid", requireCredential, trackPresence, requireUid, async (c) => {
  const settings = await loadSettings(c.env.DB);
  const { note, presence } = await readNote(c.get("account"), store(c.env), uidOf(c));
  if (!note) return noSuchNote();
  // Before the tag is compared: a deleted note is 410 also to a client that has its last version.
  if (note.deleted) return noteDeleted();

  const tag = `"${note.version}"`;
  const seconds = pollSeconds(presence, clientId(c.req.header("X-Client")), settings, new Date());
  if (matches(c.req.header("If-None-Match"), tag)) return readReply(null, tag, seconds);
  const { version, updated_at, device, kind } = note;
  return readReply(JSON.stringify({ content: await note.content(), version, updated_at, device, kind }), tag, seconds);
});

notes.put("/:uid", requireCredential, trackPresence, requireJson, requireUid, async (c) => {
  const save = parseSave(uidOf(c), parseObject(await c.req.text()));
  if ("invalid" in save) return invalid(save.invalid);
  const result = await saveNote(c.get("account"), store(c.env), save, await loadSettings(c.env.DB));
  if (!result.ok) return refused(result.reason);
  const { version, updated_at, conflict, backup_id } = result;
  return json({ version, updated_at, conflict, backup_id });
});

notes.patch("/:uid", requireCredential, trackPresence, requireJson, requireUid, async (c) => {
  const color = parseColor(parseObject(await c.req.text()));
  if (color === null) return invalid("color");
  const { max_writes_day } = await loadSettings(c.env.DB);
  const result = await setColor(c.get("account"), store(c.env), uidOf(c), color, max_writes_day);
  if (result === "daily-limit") return dailyLimit();
  if (result === "missing") return noSuchNote();
  if (result === "deleted") return noteDeleted();
  return json({ color });
});

notes.delete("/:uid", requireCredential, trackPresence, requireUid, async (c) => {
  if (uidOf(c) === "main") return json({ error: "the main note cannot be deleted" }, 403);
  const { max_writes_day } = await loadSettings(c.env.DB);
  const result = await deleteNote(c.get("account"), store(c.env), uidOf(c), max_writes_day);
  if (result === "daily-limit") return dailyLimit();
  return json({ deleted: true });
});

notes.all("/:uid", methodNotAllowed("GET, HEAD, PUT, PATCH, DELETE"));
