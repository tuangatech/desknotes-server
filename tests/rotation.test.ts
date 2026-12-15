// tests/rotation.test.ts
// Moving the notes to a new key (design 8.5): a step of the daily job, safe to repeat and to run beside saves.

import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { noteCipher, prefixesOf, type NoteCipher } from "../src/db/crypto";
import { runDaily } from "../src/jobs/daily";
import { countOlder, reencrypt } from "../src/jobs/reencrypt";
import { newAccount } from "./helpers";

const newKey = () => crypto.getRandomValues(new Uint8Array(32)).toBase64({ alphabet: "base64url", omitPadding: true });

const KEY_2 = newKey();
/** The server with both keys: what it is after `NOTE_KEY_2` is set. */
const both = () => noteCipher({ NOTE_KEY_1: env.NOTE_KEY_1, NOTE_KEY_2: KEY_2 });

/** A request to a server that has the second key as well. */
const withKey2 = { env: { NOTE_KEY_2: KEY_2 } as Partial<Env> };

beforeEach(async () => {
  // Rows of earlier tests would be counted too.
  await env.DB.batch([env.DB.prepare("DELETE FROM backups"), env.DB.prepare("DELETE FROM notes")]);
});
afterEach(() => vi.restoreAllMocks());

/** The key number each stored value is under: its first byte. */
const keyOf = (stored: string) => Uint8Array.fromBase64(stored)[0];

/** The rows that hold text: a new account's "main" note is empty. */
const rows = (table: "notes" | "backups") =>
  env.DB.prepare(`SELECT content, title FROM ${table} WHERE content <> '' ORDER BY rowid`).all<{ content: string; title: string }>();

describe("which key a row is under", () => {
  it("is told by the first two characters, for every key number", async () => {
    const numbers = [1, 2, 3, 4, 5, 15, 16, 63, 64, 99];
    for (const n of numbers) {
      const cipher = noteCipher({ [`NOTE_KEY_${n}`]: newKey() });
      const account = (await newAccount()).id;
      for (let i = 0; i < 40; i++) {
        const stored = await cipher.encrypt(account, "a", "text", `text ${i}`);
        expect(keyOf(stored)).toBe(n);
        expect(prefixesOf(n)).toContain(stored.slice(0, 2));
        for (const other of numbers.filter((m) => m !== n)) expect(prefixesOf(other)).not.toContain(stored.slice(0, 2));
      }
    }
  });
});

describe("moving to the newest key", () => {
  it("does nothing while only key 1 exists", async () => {
    const user = await newAccount();
    await user.save("a", "text");
    const before = await rows("notes");
    expect(await reencrypt(env.DB, noteCipher(env))).toEqual({ done: 0, left: 0 });
    expect((await rows("notes")).results).toEqual(before.results);
  });

  it("moves notes and their backups, keeps the text and every version and time, and the server reads it with either key", async () => {
    const user = await newAccount();
    await user.save("a", "Plum jam\nfirst");
    await user.save("a", "Plum jam\nsecond", 1);
    await user.save("b", "Other note");
    const before = await env.DB.prepare("SELECT version, updated_at, size FROM notes ORDER BY rowid").all();

    expect(await countOlder(env.DB, 2)).toBe(3);
    expect(await reencrypt(env.DB, both())).toEqual({ done: 3, left: 0 });

    for (const row of [...(await rows("notes")).results, ...(await rows("backups")).results]) {
      expect(keyOf(row.content)).toBe(2);
      expect(keyOf(row.title)).toBe(2);
    }
    expect((await env.DB.prepare("SELECT version, updated_at, size FROM notes ORDER BY rowid").all()).results).toEqual(
      before.results,
    );
    const read = await user.read("a", withKey2);
    expect((await read.json<{ content: string }>()).content).toBe("Plum jam\nsecond");
    // Saving after the move writes with the newest key.
    await user.put("a", "Plum jam\nthird", 2, {}, withKey2);
    expect(keyOf((await rows("notes")).results[0]!.content)).toBe(2);
    // And a run again finds nothing.
    expect(await reencrypt(env.DB, both())).toEqual({ done: 0, left: 0 });
  });

  it("leaves empty text empty", async () => {
    const user = await newAccount();
    await user.save("a", "text");
    expect(await reencrypt(env.DB, both())).toEqual({ done: 1, left: 0 });
    const main = await env.DB.prepare("SELECT content, title FROM notes WHERE uid = 'main'").first();
    expect(main).toEqual({ content: "", title: "" });
  });

  it("takes as many rows as it is given, and the rest in the next runs", async () => {
    const user = await newAccount();
    for (const uid of ["a", "b", "c", "d", "e"]) await user.save(uid, `note ${uid}`);
    expect(await reencrypt(env.DB, both(), 2)).toEqual({ done: 2, left: 3 });
    expect(await reencrypt(env.DB, both(), 2)).toEqual({ done: 2, left: 1 });
    expect(await reencrypt(env.DB, both(), 2)).toEqual({ done: 1, left: 0 });
  });

  it("stops at the run's share of text, but always takes one row", async () => {
    const user = await newAccount();
    for (const uid of ["a", "b", "c"]) await user.save(uid, `${uid} `.repeat(300));
    const [first, second, third] = [
      await reencrypt(env.DB, both(), 20, 1),
      await reencrypt(env.DB, both(), 20, 1),
      await reencrypt(env.DB, both(), 20, 1),
    ];
    expect([first, second, third]).toEqual([
      { done: 1, left: 2 },
      { done: 1, left: 1 },
      { done: 1, left: 0 },
    ]);
  });

  it("leaves a row that changed while the run was working, and moves it in the next", async () => {
    const user = await newAccount();
    await user.save("a", "first");
    await user.save("b", "other");
    const real = both();
    let changed = false;
    const racing: NoteCipher = {
      ...real,
      async encrypt(account, uid, field, text) {
        // A save lands after the rows were read and before they are written back.
        if (!changed) {
          changed = true;
          await user.save("a", "changed meanwhile", 1);
        }
        return real.encrypt(account, uid, field, text);
      },
    };
    const first = await reencrypt(env.DB, racing);
    // "b" moved. "a" stays under key 1, and so does the backup its save just made.
    expect(first).toEqual({ done: 1, left: 2 });
    expect(await user.content("a")).toBe("changed meanwhile");
    expect(await reencrypt(env.DB, both())).toEqual({ done: 2, left: 0 });
  });

  it("moves what it can, then fails when a row cannot be read, and leaves that row as it was", async () => {
    const user = await newAccount();
    await user.save("a", "good");
    await user.save("b", "damaged");
    const damaged = (await env.DB.prepare("SELECT content FROM notes WHERE uid = 'b'").first<string>("content"))!;
    const bad = `${damaged.slice(0, 40)}${damaged.slice(40, 41) === "A" ? "B" : "A"}${damaged.slice(41)}`;
    await env.DB.prepare("UPDATE notes SET content = ?1 WHERE uid = 'b'").bind(bad).run();
    await expect(reencrypt(env.DB, both())).rejects.toThrow("1 rows could not be decrypted");
    expect(keyOf((await env.DB.prepare("SELECT content FROM notes WHERE uid = 'a'").first<string>("content"))!)).toBe(2);
    expect((await env.DB.prepare("SELECT content FROM notes WHERE uid = 'b'").first<string>("content"))!).toBe(bad);
  });
});

describe("in the daily job", () => {
  it("moves rows after the deletions, and logs counts only", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const user = await newAccount();
    await user.save("a", "Zebra crossing at noon");
    const result = await runDaily(env.DB, { cipher: both() });
    expect(result.reencrypted).toEqual({ done: 1, left: 0 });
    const line = String(log.mock.calls.at(-1)![0]);
    expect(JSON.parse(line)).toMatchObject({ job: "daily", reencrypted: { done: 1, left: 0 } });
    expect(line).not.toContain("Zebra");
    expect(line).not.toContain(user.id);
  });

  it("says nothing about keys while only key 1 exists, and does not touch notes without a cipher", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const user = await newAccount();
    await user.save("a", "text");
    expect((await runDaily(env.DB, { cipher: noteCipher(env) })).reencrypted).toBeUndefined();
    expect((await runDaily(env.DB)).reencrypted).toBeUndefined();
    expect(keyOf((await rows("notes")).results[0]!.content)).toBe(1);
  });

  it("still does the deletions and notes its time when a row cannot be read", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const user = await newAccount();
    await user.save("a", "text");
    await env.DB.prepare("UPDATE notes SET content = 'AwAAAAAAAAAAAAAAAAAAAAAAAAAAAA==' WHERE uid = 'a'").run();
    await env.DB.prepare("DELETE FROM settings WHERE name = 'daily_job_at'").run();
    await expect(runDaily(env.DB, { cipher: both() })).rejects.toThrow("could not be decrypted");
    const at = await env.DB.prepare("SELECT value FROM settings WHERE name = 'daily_job_at'").first();
    expect(at).not.toBeNull();
  });
});
