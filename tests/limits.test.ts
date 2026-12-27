// tests/limits.test.ts
// The limits of an account (spec 4.4).

import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it } from "vitest";
import { newAccount, resetSettings, setSetting } from "./helpers";

afterEach(resetSettings);

const error = async (reply: Response) => [reply.status, (await reply.json<{ error: string }>()).error];

type User = Awaited<ReturnType<typeof newAccount>>;

/** Fills the account to 7 notes. */
async function fill(user: User): Promise<void> {
  for (let i = 1; i < 7; i++) await user.save(`n${i}`, `note ${i}`);
}

/** As if the account had made this many writes on the day given. */
async function setWrites(user: User, writes: number, day = "now"): Promise<void> {
  await env.DB.prepare("UPDATE accounts SET writes_today = ?2, writes_day = date(?3) WHERE id = ?1")
    .bind(user.id, writes, day)
    .run();
}

describe("notes", () => {
  it("stops at 7 that are not deleted", async () => {
    const user = await newAccount();
    await fill(user);
    expect(await error(await user.put("n7", "one too many"))).toEqual([409, "note limit reached"]);
    expect(await user.count()).toBe(7);
    await user.remove("n1");
    await user.save("n7", "now there is room");
  });

  it("does not count the Focus and the Reminders, which are of the account's own", async () => {
    const user = await newAccount();
    await fill(user);
    // At the limit, the two fixed notes can still be made, each of its own kind, whatever the client says.
    expect((await user.put("focus", "- [ ] task", 0, { kind: "note" })).status).toBe(200);
    expect((await user.put("reminders", "[3pm] Call Sam", 0, { kind: "focus" })).status).toBe(200);
    const kinds = Object.fromEntries((await user.notes()).map((note) => [note.uid, note.kind]));
    expect([kinds["focus"], kinds["reminders"]]).toEqual(["focus", "reminder"]);
    expect(await error(await user.put("n7", "one too many"))).toEqual([409, "note limit reached"]);
    // And they do not use up the room of the others.
    await user.remove("n1");
    await user.save("n7", "now there is room");
    expect(await user.count()).toBe(10);
  });

  it("never removes a deleted note early, and stops at 21 in all", async () => {
    const user = await newAccount();
    for (let i = 1; i <= 20; i++) {
      await user.save(`n${i}`, `note ${i}`);
      await user.remove(`n${i}`);
    }
    expect(await user.count()).toBe(21);
    expect(await error(await user.put("more", "text"))).toEqual([409, "too many deleted notes"]);
    expect(await user.count("deleted_at IS NOT NULL")).toBe(20);

    // As "Delete forever" will.
    await env.DB.prepare("DELETE FROM notes WHERE account_id = ?1 AND uid = 'n1'").bind(user.id).run();
    await user.save("more", "text");
  });

  it("brings a deleted note back even above the limit", async () => {
    const user = await newAccount();
    await user.save("back", "text");
    await user.remove("back");
    await fill(user);
    await user.save("back", "changed", 1);
    expect(await user.count("deleted_at IS NULL")).toBe(8);
  });

  it("keeps the notes over a lowered limit working, and adds none", async () => {
    const user = await newAccount();
    await fill(user);
    await setSetting("max_notes", 2);
    await user.save("n6", "note 6, longer", 1);
    expect(await user.notes()).toHaveLength(7);
    expect((await user.put("new", "text")).status).toBe(409);
  });
});

describe("the length of a note", () => {
  it("is 20 000 characters, counted by code point", async () => {
    const user = await newAccount();
    await user.save("a", "😀".repeat(20_000));
    expect(await error(await user.put("b", "x".repeat(20_001)))).toEqual([413, "note too long"]);
    expect(await user.count("uid = 'b'")).toBe(0);
    // CRLF counts once.
    await user.save("c", `${"x".repeat(19_999)}\r\n`);
  });

  it("lets a note over a lowered limit shrink, not grow", async () => {
    const user = await newAccount();
    await user.save("a", "x".repeat(3_000));
    await setSetting("max_note_chars", 1_000);
    await user.save("a", "y".repeat(2_999), 1);
    await user.save("a", "z".repeat(2_999), 2);
    expect(await error(await user.put("a", "z".repeat(3_000), 3))).toEqual([413, "note too long"]);
  });
});

describe("the writes of a day", () => {
  it("counts saves, colour changes and deletes, not reads or repeats", async () => {
    const user = await newAccount();
    await user.save("a", "text");
    await user.save("a", "text", 1);
    await user.save("a", "more text", 1);
    await user.paint("a", "red");
    await user.remove("a");
    await user.remove("a");
    await user.remove("never");
    await user.list();
    const row = await env.DB.prepare("SELECT writes_today AS n FROM accounts WHERE id = ?1").bind(user.id).first("n");
    expect(row).toBe(4);
  });

  it("answers 429 over the limit, and goes on reading", async () => {
    const user = await newAccount();
    await user.save("a", "text");
    await setWrites(user, 1_000);
    for (const reply of [
      await user.put("a", "more", 1),
      await user.put("b", "new"),
      await user.paint("a", "red"),
      await user.remove("a"),
    ]) {
      expect(reply.headers.get("Retry-After")).toBe("3600");
      expect(await error(reply)).toEqual([429, "daily limit reached"]);
    }
    expect(await user.content("a")).toBe("text");
    expect((await user.list()).status).toBe(200);
  });

  it("holds when requests arrive together: only the writes that are left get through", async () => {
    const user = await newAccount();
    for (const uid of ["a", "b", "c", "d"]) await user.save(uid, "text");
    const used = async () =>
      env.DB.prepare("SELECT writes_today AS n FROM accounts WHERE id = ?1").bind(user.id).first<number>("n");

    // Three writes are left, and ten requests ask for them: new notes, edits, colours and deletes.
    await setWrites(user, 997);
    const replies = await Promise.all([
      user.put("e", "new"),
      user.put("f", "new"),
      user.put("a", "edited", 1),
      user.put("b", "edited", 1),
      user.paint("c", "red"),
      user.paint("d", "red"),
      user.remove("a"),
      user.remove("b"),
      user.remove("c"),
      user.remove("d"),
    ]);
    const answers = replies.map((reply) => reply.status);
    expect(answers.filter((status) => status === 429)).toHaveLength(7);
    expect(answers.filter((status) => status === 200)).toHaveLength(3);
    expect(await used()).toBe(1_000);
  });

  it("does not change a note whose write is refused", async () => {
    const user = await newAccount();
    await user.save("a", "text");
    await setWrites(user, 1_000);
    for (const reply of [await user.put("a", "more", 1), await user.paint("a", "red"), await user.remove("a")]) {
      expect(reply.status).toBe(429);
    }
    expect(await user.content("a")).toBe("text");
    expect(await user.backups("a")).toEqual([]);
    expect((await user.notes()).find((note) => note.uid === "a")?.color).toBeNull();
    expect(await user.count("deleted_at IS NOT NULL")).toBe(0);
  });

  it("takes the last write of the day for a delete, and counts it once", async () => {
    const user = await newAccount();
    await user.save("a", "text");
    await setWrites(user, 999);
    expect((await user.remove("a")).status).toBe(200);
    expect(await user.count("deleted_at IS NOT NULL")).toBe(1);
    const row = await env.DB.prepare("SELECT writes_today AS n FROM accounts WHERE id = ?1").bind(user.id).first("n");
    expect(row).toBe(1_000);
  });

  it("starts again at 00:00 UTC", async () => {
    const user = await newAccount();
    await setWrites(user, 1_000, "-1 day");
    await user.save("a", "text");
    const row = await env.DB.prepare("SELECT writes_today, writes_day = date('now') AS today FROM accounts WHERE id = ?1")
      .bind(user.id)
      .first();
    expect(row).toEqual({ writes_today: 1, today: 1 });
  });
});

describe("the storage of an account", () => {
  it("refuses a save that would grow it past the limit, and no other", async () => {
    const user = await newAccount();
    await user.save("a", "x".repeat(2_000));
    await setSetting("note_storage_mb", 1);
    // A deleted note counts too.
    await env.DB.prepare(
      "INSERT INTO notes (account_id, uid, content, deleted_at) VALUES (?1, 'big', ?2, datetime('now'))",
    )
      .bind(user.id, "A".repeat(1_048_000))
      .run();

    expect(await error(await user.put("a", "x".repeat(2_500), 1))).toEqual([413, "account storage full"]);
    expect(await error(await user.put("b", "y".repeat(1_000)))).toEqual([413, "account storage full"]);
    expect((await user.put("a", "x".repeat(1_000), 1)).status).toBe(200);
    expect((await user.put("a", "z".repeat(1_000), 2)).status).toBe(200);
    expect((await user.paint("a", "red")).status).toBe(200);
  });
});
