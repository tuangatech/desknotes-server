// tests/encryption.test.ts
// Note text and titles in the database (design 8.5).

import { env } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";
import { newAccount } from "./helpers";

const SECRET = "Zebra crossing at noon";

const otherKey = () =>
  crypto.getRandomValues(new Uint8Array(32)).toBase64({ alphabet: "base64url", omitPadding: true });

type User = Awaited<ReturnType<typeof newAccount>>;

const stored = (user: User, uid: string) =>
  env.DB.prepare("SELECT content, title, version, color FROM notes WHERE account_id = ?1 AND uid = ?2")
    .bind(user.id, uid)
    .first<{ content: string; title: string; version: number; color: string | null }>();

/** The bytes of a stored value: the first is the number of the key that wrote it. */
const keyNumber = (value: string) => Uint8Array.fromBase64(value)[0];

describe("what is stored", () => {
  it("never holds the text of a note, title or backup", async () => {
    const user = await newAccount();
    await user.save("a", `${SECRET}\nfirst`);
    await user.save("a", `${SECRET}\nsecond`, 0);
    const { results } = await env.DB.prepare(
      "SELECT content, title FROM notes WHERE account_id = ?1 AND uid = 'a' UNION ALL SELECT content, title FROM backups WHERE account_id = ?1",
    )
      .bind(user.id)
      .all<{ content: string; title: string }>();
    expect(results).toHaveLength(2);
    for (const value of results.flatMap((row) => [row.content, row.title])) {
      expect(value).toMatch(/^[A-Za-z0-9+/]+=*$/);
      expect(new TextDecoder().decode(Uint8Array.fromBase64(value))).not.toContain("Zebra");
      expect(keyNumber(value)).toBe(1);
    }
  });

  it("differs each time the same text is stored", async () => {
    const user = await newAccount();
    await user.save("a", SECRET);
    await user.save("b", SECRET);
    expect((await stored(user, "a"))!.content).not.toBe((await stored(user, "b"))!.content);
  });

  it("is empty for empty text", async () => {
    const user = await newAccount();
    await user.save("a", "text");
    await user.save("a", "", 1);
    expect(await stored(user, "a")).toMatchObject({ content: "", title: "" });
  });
});

describe("bytes that are not the owner's", () => {
  const copy = (from: User, fromUid: string, to: User, toUid: string, column: "content" | "title") =>
    env.DB.prepare(
      `UPDATE notes SET ${column} = (SELECT ${column} FROM notes WHERE account_id = ?1 AND uid = ?2)
        WHERE account_id = ?3 AND uid = ?4`,
    )
      .bind(from.id, fromUid, to.id, toUid)
      .run();

  it("do not decrypt in another account or note", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const [alice, bob] = [await newAccount(), await newAccount()];
    await alice.save("a", SECRET);
    await bob.save("a", "mine");
    await alice.save("b", "other");

    await copy(alice, "a", bob, "a", "content");
    await copy(alice, "a", alice, "b", "content");
    for (const reply of [await bob.read("a"), await alice.read("b")]) {
      expect(reply.status).toBe(503);
      expect(await reply.text()).not.toContain("Zebra");
    }
    // Nor the title as the text, or the other way round.
    await env.DB.prepare("UPDATE notes SET title = content WHERE account_id = ?1 AND uid = 'a'").bind(alice.id).run();
    expect((await alice.list()).status).toBe(503);
    log.mockRestore();
  });
});

describe("a wrong or missing key", () => {
  it.each([
    ["wrong", () => otherKey()],
    ["missing", () => ""],
    ["too short", () => "AAAA"],
  ])("%s: 503, and nothing changes", async (_, key) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const user = await newAccount();
    await user.save("a", SECRET);
    const before = await stored(user, "a");
    const options = { env: { NOTE_KEY_1: key() } };
    for (const reply of [
      await user.read("a", options),
      await user.list(options),
      await user.put("a", "over it", 1, {}, options),
      await user.put("a", "", 1, {}, options),
    ]) {
      expect(reply.status).toBe(503);
      expect(await reply.json()).toEqual({ error: "server error" });
    }
    expect(await stored(user, "a")).toEqual(before);
    expect(await user.backups("a")).toEqual([]);
    for (const [line] of log.mock.calls) expect(String(line)).not.toContain("Zebra");
    log.mockRestore();
  });
});

describe("two keys side by side", () => {
  it("writes with the highest number and reads with the one the bytes name", async () => {
    const user = await newAccount();
    await user.save("old", SECRET);
    const both = { env: { NOTE_KEY_2: otherKey() } as unknown as Partial<Env> };

    const read = await user.read("old", both);
    expect(await read.json()).toMatchObject({ content: SECRET });
    expect((await user.put("new", "text", 0, {}, both)).status).toBe(200);
    expect(keyNumber((await stored(user, "new"))!.content)).toBe(2);
    expect(keyNumber((await stored(user, "old"))!.content)).toBe(1);

    // A backup is a copy of the old bytes, so it keeps the old number.
    await user.put("old", "replaced", 1, {}, both);
    const [backup] = await user.backups("old");
    expect(keyNumber(backup!.content)).toBe(1);
    expect(keyNumber((await stored(user, "old"))!.content)).toBe(2);
  });
});
