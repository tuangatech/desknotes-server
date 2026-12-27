// tests/job.test.ts
// The daily job (design 12.1, spec 12): what it removes, what it leaves, and when it says it ran.

import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "../src/index";
import { runDaily } from "../src/jobs/daily";
import { newAccount, resetSettings, setSetting, setState } from "./helpers";

type User = Awaited<ReturnType<typeof newAccount>>;

let log: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  log = vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(async () => {
  vi.restoreAllMocks();
  await resetSettings();
  await env.DB.prepare("DELETE FROM settings WHERE name = 'daily_job_at'").run();
});

const run = (options?: Parameters<typeof runDaily>[1]) => runDaily(env.DB, options);

/** How many rows a query finds. */
async function count(sql: string, ...values: (string | number)[]): Promise<number> {
  return (await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${sql}`).bind(...values).first<{ n: number }>())!.n;
}

/** Adds `n` backups to a note, each replaced `daysAgo` days ago. */
async function addBackups(user: User, uid: string, n: number, daysAgo: number): Promise<void> {
  const statements = Array.from({ length: n }, () =>
    env.DB.prepare(
      `INSERT INTO backups (account_id, note_uid, content, title, chars, version, saved_at, replaced_at)
       VALUES (?1, ?2, 'x', 'x', 1, 1, datetime('now', ?3), datetime('now', ?3))`,
    ).bind(user.id, uid, `-${daysAgo} days`),
  );
  await env.DB.batch(statements);
}

/** Marks a note deleted `daysAgo` days ago. */
const deleteAgo = (user: User, uid: string, daysAgo: number) =>
  env.DB.prepare("UPDATE notes SET deleted_at = datetime('now', ?3) WHERE account_id = ?1 AND uid = ?2")
    .bind(user.id, uid, `-${daysAgo} days`)
    .run();

const lastRun = () =>
  env.DB.prepare("SELECT value FROM settings WHERE name = 'daily_job_at'").first<string>("value");

describe("deleted notes", () => {
  it("removes a note deleted over 7 days ago, with its backups, and keeps a newer one", async () => {
    const user = await newAccount();
    await user.save("old", "old text");
    await user.save("new", "new text");
    await addBackups(user, "old", 3, 1);
    await addBackups(user, "new", 2, 1);
    await deleteAgo(user, "old", 8);
    await deleteAgo(user, "new", 6);

    const result = await run();
    expect(result.finished).toBe(true);
    expect(await user.count("uid = 'old'")).toBe(0);
    expect(await count("backups WHERE account_id = ?1 AND note_uid = 'old'", user.id)).toBe(0);
    expect(await user.count("uid = 'new'")).toBe(1);
    expect(await count("backups WHERE account_id = ?1 AND note_uid = 'new'", user.id)).toBe(2);
  });

  it("follows the setting for how long a deleted note stays", async () => {
    const user = await newAccount();
    await user.save("a", "text");
    await deleteAgo(user, "a", 3);
    await run();
    expect(await user.count("uid = 'a'")).toBe(1);
    await setSetting("deleted_days", 2);
    await run();
    expect(await user.count("uid = 'a'")).toBe(0);
  });

  it("lets a user held by 3 × max_notes make a note again", async () => {
    const user = await newAccount();
    for (let i = 1; i <= 20; i++) {
      await user.save(`n${i}`, `note ${i}`);
      await user.remove(`n${i}`);
    }
    expect((await user.put("more", "text")).status).toBe(409);
    await env.DB.prepare("UPDATE notes SET deleted_at = datetime('now', '-8 days') WHERE account_id = ?1 AND deleted_at IS NOT NULL")
      .bind(user.id)
      .run();
    await run();
    expect((await user.put("more", "text")).status).toBe(200);
  });
});

describe("backups", () => {
  it("removes those over 90 days old, but never a note's newest 3", async () => {
    const user = await newAccount();
    await user.save("a", "text");
    await addBackups(user, "a", 6, 100);
    await addBackups(user, "a", 2, 80);
    await run();
    const left = await env.DB.prepare(
      "SELECT replaced_at < datetime('now', '-90 days') AS old FROM backups WHERE account_id = ?1 AND note_uid = 'a' ORDER BY id",
    )
      .bind(user.id)
      .all<{ old: number }>();
    // 8 backups: the newest 2 are 80 days old, and of the 100-day-old ones the newest stays: 3 in all.
    expect(left.results.map((row) => row.old)).toEqual([1, 0, 0]);
  });

  it("keeps all of a note's backups while they are young", async () => {
    const user = await newAccount();
    await user.save("a", "text");
    await addBackups(user, "a", 10, 89);
    await run();
    expect(await count("backups WHERE account_id = ?1", user.id)).toBe(10);
  });
});

describe("invitations and presence", () => {
  it("removes an expired invitation and a day-old presence row, and keeps the others", async () => {
    const user = await newAccount();
    const other = await newAccount();
    await env.DB.batch([
      env.DB.prepare("INSERT INTO invites (code_hash, account_id, expires_at) VALUES ('a', ?1, datetime('now', '-1 hour'))").bind(user.id),
      env.DB.prepare("INSERT INTO invites (code_hash, account_id, expires_at) VALUES ('b', ?1, datetime('now', '+1 day'))").bind(other.id),
      env.DB.prepare("INSERT INTO presence (account_id, client, active_at) VALUES (?1, 'old', datetime('now', '-2 days'))").bind(user.id),
      env.DB.prepare("INSERT INTO presence (account_id, client, active_at) VALUES (?1, 'new', datetime('now', '-1 hour'))").bind(user.id),
    ]);
    await run();
    expect(await count("invites")).toBeGreaterThanOrEqual(1);
    expect(await count("invites WHERE code_hash = 'a'")).toBe(0);
    expect(await count("invites WHERE code_hash = 'b'")).toBe(1);
    expect(await count("presence WHERE client = 'old'")).toBe(0);
    expect(await count("presence WHERE client = 'new'")).toBe(1);
  });

  it("removes sign-out records past their expiry and keeps the others", async () => {
    const user = await newAccount();
    const now = Math.floor(Date.now() / 1000);
    await env.DB.batch([
      env.DB.prepare("INSERT INTO revoked_sessions (account_id, session_id, expires_at) VALUES (?1, 'one', ?2)").bind(user.id, now - 10),
      env.DB.prepare("INSERT INTO revoked_sessions (account_id, session_id, expires_at) VALUES (?1, 'two', ?2)").bind(user.id, now + 3600),
    ]);
    const result = await run();
    expect(result.removed["sign-out records"]).toBe(1);
    expect(await count("revoked_sessions WHERE account_id = ?1 AND session_id = 'one'", user.id)).toBe(0);
    expect(await count("revoked_sessions WHERE account_id = ?1 AND session_id = 'two'", user.id)).toBe(1);
  });
});

describe("accounts", () => {
  const rowsOf = async (user: User) =>
    (
      await Promise.all(
        ["accounts WHERE id", "notes WHERE account_id", "backups WHERE account_id", "tokens WHERE account_id"].map((table) =>
          count(`${table} = ?1`, user.id),
        ),
      )
    ).reduce((a, b) => a + b, 0);

  it("removes an account past its deletion date, with everything it owns", async () => {
    const user = await newAccount();
    await user.save("a", "text");
    await addBackups(user, "a", 4, 1);
    await env.DB.prepare("INSERT INTO presence (account_id, client) VALUES (?1, 'c')").bind(user.id).run();
    await setState(user.id, "deleting", { deletedBy: "user" });
    await env.DB.prepare("UPDATE accounts SET delete_after = datetime('now', '-1 minute') WHERE id = ?1").bind(user.id).run();

    expect((await run()).finished).toBe(true);
    expect(await rowsOf(user)).toBe(0);
    expect(await count("presence WHERE account_id = ?1", user.id)).toBe(0);
  });

  it("keeps an account whose date has not come", async () => {
    const user = await newAccount();
    await user.save("a", "text");
    await setState(user.id, "deleting", { deletedBy: "user" });
    await run();
    expect(await user.count()).toBe(2);
    expect(await count("accounts WHERE id = ?1", user.id)).toBe(1);
  });

  it("removes the account of an admin's delete at the next run", async () => {
    const user = await newAccount();
    await user.save("a", "text");
    const reply = await env.DB.prepare(
      "UPDATE accounts SET status = 'deleting', deleted_by = 'admin', delete_after = datetime('now') WHERE id = ?1",
    )
      .bind(user.id)
      .run();
    expect(reply.meta.changes).toBe(1);
    await run();
    expect(await rowsOf(user)).toBe(0);
  });

  it("removes an empty account unused for 90 days, and no other", async () => {
    const empty = await newAccount();
    const written = await newAccount();
    const recent = await newAccount();
    const suspended = await newAccount();
    await written.save("a", "some text");
    await setState(suspended.id, "suspended");
    await env.DB.prepare("UPDATE accounts SET last_seen_at = datetime('now', '-91 days') WHERE id IN (?1, ?2, ?3)")
      .bind(empty.id, written.id, suspended.id)
      .run();
    await run();
    expect(await count("accounts WHERE id = ?1", empty.id)).toBe(0);
    expect(await count("accounts WHERE id = ?1", written.id)).toBe(1);
    expect(await count("accounts WHERE id = ?1", recent.id)).toBe(1);
    expect(await count("accounts WHERE id = ?1", suspended.id)).toBe(1);
  });

  it("keeps an unused account whose only notes are deleted ones that still hold text", async () => {
    const user = await newAccount();
    await user.save("a", "text");
    await user.remove("a");
    await env.DB.prepare("UPDATE accounts SET last_seen_at = datetime('now', '-91 days') WHERE id = ?1").bind(user.id).run();
    await run();
    expect(await count("accounts WHERE id = ?1", user.id)).toBe(1);
  });

  it("leaves another account's rows alone", async () => {
    const gone = await newAccount();
    const stays = await newAccount();
    await stays.save("a", "keep this");
    await addBackups(stays, "a", 3, 1);
    await setState(gone.id, "deleting", { deletedBy: "admin" });
    await env.DB.prepare("UPDATE accounts SET delete_after = datetime('now') WHERE id = ?1").bind(gone.id).run();
    await run();
    expect(await stays.content("a")).toBe("keep this");
    expect(await count("backups WHERE account_id = ?1", stays.id)).toBe(3);
  });
});

describe("a run", () => {
  it("writes the time when it has finished, and not before", async () => {
    const user = await newAccount();
    for (let i = 1; i <= 5; i++) {
      await user.save(`n${i}`, `note ${i}`);
      await deleteAgo(user, `n${i}`, 8);
    }
    expect(await lastRun()).toBeNull();

    // Two notes a round, two rounds: not enough.
    const first = await run({ rows: 2, rounds: 2 });
    expect(first.finished).toBe(false);
    expect(first.rounds).toBe(2);
    expect(await lastRun()).toBeNull();
    expect(await user.count("deleted_at IS NOT NULL")).toBe(1);

    // The next night carries on, and ends.
    const second = await run({ rows: 2, rounds: 5 });
    expect(second.finished).toBe(true);
    expect(await user.count("deleted_at IS NOT NULL")).toBe(0);
    expect(await lastRun()).toMatch(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/);
  });

  it("can run twice, and the second finds nothing", async () => {
    const user = await newAccount();
    await user.save("a", "text");
    await deleteAgo(user, "a", 9);
    const first = await run();
    const second = await run();
    expect(first.removed["deleted notes"]).toBe(1);
    expect(second.rounds).toBe(1);
    expect(Object.values(second.removed).every((n) => n === 0)).toBe(true);
  });

  it("logs counts and nothing else", async () => {
    const user = await newAccount();
    await user.save("secret-uid", "secret words");
    await deleteAgo(user, "secret-uid", 9);
    await run();
    const line = String(log.mock.calls.at(-1)![0]);
    expect(JSON.parse(line)).toMatchObject({ job: "daily", finished: true });
    for (const word of ["secret-uid", "secret words", user.id, user.email]) expect(line).not.toContain(word);
  });

  it("is what the Cron Trigger runs", async () => {
    const user = await newAccount();
    await user.save("a", "text");
    await deleteAgo(user, "a", 9);
    const waiting: Promise<unknown>[] = [];
    worker.scheduled({ cron: "0 3 * * *", scheduledTime: Date.now(), type: "scheduled", noRetry() {} } as ScheduledController, env, {
      waitUntil: (promise: Promise<unknown>) => void waiting.push(promise),
      passThroughOnException() {},
    } as unknown as ExecutionContext);
    await Promise.all(waiting);
    expect(await user.count("uid = 'a'")).toBe(0);
    expect(await lastRun()).not.toBeNull();
  });
});
