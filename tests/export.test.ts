// tests/export.test.ts
// The three calls of "Download my data" (spec 9.2).

import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { newAccount, send, setState } from "./helpers";

interface Overview {
  account: Record<string, unknown>;
  computers: Record<string, unknown>[];
  notes: { uid: string; kind: string; deleted_at: string | null; backups: number }[];
}

interface Backups {
  backups: { id: number; content: string; version: number; chars: number }[];
  next: number | null;
}

/** An account with a note with 7 backups, a deleted Focus and a note in Vietnamese. */
async function filled() {
  const user = await newAccount();
  // Each save removes all of the text before it, so each keeps a backup.
  for (let version = 0; version < 8; version++) await user.save("work", String(version).repeat(120), version);
  await user.put("gone", "a deleted task", 0, { kind: "focus" });
  await user.remove("gone");
  await user.save("vn", "Ghi chú 😀\ndòng hai");
  return user;
}

const get = async <T>(user: Awaited<ReturnType<typeof newAccount>>, path: string) => {
  const reply = await user.web("GET", path);
  expect(reply.status).toBe(200);
  return reply.json<T>();
};

describe("the export", () => {
  it("lists the account, its computers and every note, without text or hashes", async () => {
    const user = await filled();
    const body = await get<Overview>(user, "/account/export");
    expect(body.account).toEqual({
      id: user.id,
      email: user.email,
      status: "active",
      created_at: expect.any(String),
      terms_accepted_at: null,
      last_seen_at: expect.any(String),
      key_replaced_at: null,
      focus: { minutes: 20, tasks: 3, chars: 30 },
      country: null,
      region: null,
      city: null,
    });
    expect(body.computers).toEqual([
      { name: "test", system: null, app_version: null, created_at: expect.any(String), last_used_at: expect.any(String) },
    ]);
    expect(body.notes.map((note) => [note.uid, note.kind, note.deleted_at !== null, note.backups]).sort()).toEqual([
      ["gone", "focus", true, 0],
      ["main", "note", false, 0],
      ["vn", "note", false, 0],
      ["work", "note", false, 7],
    ]);
    const text = JSON.stringify(body);
    for (const secret of ["dòng", "a deleted task", "hash", "key_hash"]) expect(text).not.toContain(secret);
  });

  it("has the location, without the city", async () => {
    const user = await newAccount();
    await user.list({ cf: { country: "VN", region: "Hanoi", city: "Hanoi" } });
    const { account } = await get<Overview>(user, "/account/export");
    expect(account).toMatchObject({ country: "VN", region: "Hanoi", city: null });
  });

  it("gives each note with its text, deleted ones too", async () => {
    const user = await filled();
    expect(await get(user, "/account/export/notes/vn")).toMatchObject({ uid: "vn", content: "Ghi chú 😀\ndòng hai" });
    expect(await get(user, "/account/export/notes/gone")).toMatchObject({
      content: "a deleted task",
      deleted_at: expect.any(String),
    });
    expect(await get(user, "/account/export/notes/main")).toMatchObject({ content: "" });
  });

  it("gives a note's backups 5 at a time, oldest first", async () => {
    const user = await filled();
    const first = await get<Backups>(user, "/account/export/notes/work/backups");
    expect(first.backups.map((backup) => backup.version)).toEqual([1, 2, 3, 4, 5]);
    expect(first.next).toBe(first.backups[4]!.id);
    expect(first.backups[0]!.content).toBe("0".repeat(120));
    const rest = await get<Backups>(user, `/account/export/notes/work/backups?after=${first.next}`);
    expect(rest.backups.map((backup) => backup.version)).toEqual([6, 7]);
    expect(rest.next).toBeNull();
    expect(await get(user, "/account/export/notes/vn/backups?after=0")).toEqual({ backups: [], next: null });
  });

  it("checks what it is asked for", async () => {
    const user = await newAccount();
    expect((await user.web("GET", "/account/export/notes/nothing")).status).toBe(404);
    expect((await user.web("GET", "/account/export/notes/nothing/backups")).status).toBe(404);
    expect((await user.web("GET", "/account/export/notes/Upper")).status).toBe(422);
    for (const after of ["-1", "x", "1.5", ""]) {
      expect((await user.web("GET", `/account/export/notes/main/backups?after=${after}`)).status).toBe(422);
    }
  });

  it("works for a suspended account", async () => {
    const user = await filled();
    await setState(user.id, "suspended");
    expect((await user.web("GET", "/account/export")).status).toBe(200);
    expect((await user.web("GET", "/account/export/notes/work")).status).toBe(200);
    expect((await user.web("GET", "/account/export/notes/work/backups")).status).toBe(200);
  });

  it("takes the session cookie only, never a token", async () => {
    const user = await newAccount();
    for (const path of ["/account/export", "/account/export/notes/main", "/account/export/notes/main/backups"]) {
      for (const options of [{ token: user.token }, {}]) {
        const reply = await send("GET", path, options);
        expect(reply.status).toBe(401);
        expect(await reply.json()).toEqual({ error: "unauthorized" });
      }
    }
  });

  it("answers 429 with Retry-After, which the page waits for", async () => {
    const user = await newAccount();
    const reply = await user.web("GET", "/account/export", { env: { LIMIT: { limit: async () => ({ success: false }) } } });
    expect(reply.status).toBe(429);
    expect(reply.headers.get("Retry-After")).toBe("60");
  });

  it("costs no daily write", async () => {
    const user = await filled();
    const writes = () => env.DB.prepare("SELECT writes_today FROM accounts WHERE id = ?1").bind(user.id).first();
    const before = await writes();
    await user.web("GET", "/account/export/notes/work/backups");
    expect(await writes()).toEqual(before);
  });
});
