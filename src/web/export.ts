// src/web/export.ts
// The three calls that "Download my data" is put together from (spec 9.2). The page's script does
// the putting together, to keep each request within the CPU limit.

import { Hono } from "hono";
import { validUid } from "../api/input";
import { noteCipher } from "../db/crypto";
import { exportBackups, exportNote, exportOverview } from "../db/export";
import type { Store } from "../db/notes";
import type { AppEnv } from "../http/env";
import { json } from "../http/json";
import { signedInForData } from "./guard";

const store = (env: Env): Store => ({ db: env.DB, cipher: noteCipher(env) });

const invalid = (field: string) => json({ error: `invalid ${field}` }, 422);
const noSuchNote = () => json({ error: "no such note" }, 404);

export const exportData = new Hono<AppEnv>();

exportData.get("/", signedInForData, async (c) => json(await exportOverview(c.get("account"), c.env.DB)));

exportData.get("/notes/:uid", signedInForData, async (c) => {
  const uid = c.req.param("uid");
  if (!validUid(uid)) return invalid("uid");
  const note = await exportNote(c.get("account"), store(c.env), uid);
  return note ? json(note) : noSuchNote();
});

exportData.get("/notes/:uid/backups", signedInForData, async (c) => {
  const uid = c.req.param("uid");
  if (!validUid(uid)) return invalid("uid");
  const after = c.req.query("after") ?? "0";
  if (!/^\d{1,15}$/.test(after)) return invalid("after");
  const result = await exportBackups(c.get("account"), store(c.env), uid, Number(after));
  return result ? json(result) : noSuchNote();
});
