// tests/pruning.test.ts
// Which backups go (spec 7.4): the SQL that runs, held against the rules as plain functions.

import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it } from "vitest";
import { pruneByCount, pruneBySize } from "../src/db/pruning";
import { overCount, overSize, type BackupInfo } from "../src/notes/pruning";
import { newAccount, resetSettings, setSetting } from "./helpers";

afterEach(resetSettings);

const now = new Date();
const daysAgo = (days: number) =>
  new Date(now.getTime() - days * 24 * 60 * 60 * 1000).toISOString().slice(0, 19).replace("T", " ");

const backup = (id: number, days: number, more: Partial<BackupInfo> = {}): BackupInfo => ({
  id,
  noteUid: "a",
  size: 10,
  replacedAt: daysAgo(days),
  ...more,
});

describe("the rules", () => {
  it("removes the oldest first, and never the newest", () => {
    const backups = [backup(1, 30), backup(2, 20), backup(3, 10)];
    expect(overCount(backups, 2, now)).toEqual([1]);
    expect(overCount(backups, 3, now)).toEqual([]);
    expect(overSize(backups, 0, now).sort()).toEqual([1, 2]);
  });

  it("removes unprotected ones before the first of each day", () => {
    // Day 3: 1 is its first. Today: 2 is the first, 3 to 5 are a flood.
    const backups = [backup(1, 3), backup(2, 0), backup(3, 0), backup(4, 0), backup(5, 0)];
    expect(overCount(backups, 3, now).sort()).toEqual([3, 4]);
    // When that is not enough, the oldest protected one goes.
    expect(overCount(backups, 2, now).sort()).toEqual([1, 3, 4]);
  });

  it("protects the last 7 days only", () => {
    const backups = [backup(1, 7), backup(2, 6), backup(3, 0), backup(4, 0), backup(5, 0)];
    expect(overCount(backups, 3, now).sort()).toEqual([1, 4]);
  });

  it("keeps the newest of each note, whatever the size", () => {
    const backups = [
      backup(1, 40, { noteUid: "old", size: 500 }),
      backup(2, 2, { size: 500 }),
      backup(3, 0, { size: 500 }),
    ];
    expect(overSize(backups, 100, now)).toEqual([2]);
  });
});

/** A small generator, so that a failure can be run again. */
function random(seed: number): () => number {
  return () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
}

/** Stores made-up backups for two notes, oldest first, and returns them. */
async function scatter(seed: number) {
  const user = await newAccount();
  await user.save("a", "a");
  await user.save("b", "b");
  const next = random(seed);
  const days = Array.from({ length: 30 }, () => Math.floor(next() * 12)).sort((a, b) => b - a);
  const rows: BackupInfo[] = [];
  for (const day of days) {
    const noteUid = next() < 0.6 ? "a" : "b";
    const size = 1 + Math.floor(next() * 200);
    const replacedAt = daysAgo(day);
    const row = await env.DB.prepare(
      `INSERT INTO backups (account_id, note_uid, content, title, chars, version, saved_at, replaced_at)
       VALUES (?1, ?2, ?3, '', 1, 1, ?4, ?4) RETURNING id`,
    )
      .bind(user.id, noteUid, "A".repeat(size), replacedAt)
      .first<{ id: number }>();
    rows.push({ id: row!.id, noteUid, size, replacedAt });
  }
  return { user, rows };
}

async function left(account: string): Promise<number[]> {
  const { results } = await env.DB.prepare("SELECT id FROM backups WHERE account_id = ?1 ORDER BY id")
    .bind(account)
    .all<{ id: number }>();
  return results.map((row) => row.id);
}

const without = (rows: BackupInfo[], removed: number[]) =>
  rows.map((row) => row.id).filter((id) => !removed.includes(id));

describe("the SQL", () => {
  it.each([1, 2, 3, 4, 5, 6])("removes by count what the rules remove (%i)", async (seed) => {
    const { user, rows } = await scatter(seed);
    await pruneByCount(env.DB, user.id, "a", 5).run();
    const ofA = rows.filter((row) => row.noteUid === "a");
    expect(await left(user.id)).toEqual(without(rows, overCount(ofA, 5, now)));
  });

  it.each([1, 2, 3, 4, 5, 6])("removes by size what the rules remove (%i)", async (seed) => {
    const { user, rows } = await scatter(seed);
    await pruneBySize(env.DB, user.id, 1_000).run();
    expect(await left(user.id)).toEqual(without(rows, overSize(rows, 1_000, now)));
  });
});

describe("through the API", () => {
  it("keeps each day's first backup through a flood of saves", async () => {
    await setSetting("max_backups", 5);
    const user = await newAccount();
    await user.save("a", "monday");
    let version = 1;
    const save = async (text: string) => ({ version } = await user.save("a", text, version));
    const age = (days: number) =>
      env.DB.prepare(
        `UPDATE backups SET replaced_at = datetime('now', ?2) WHERE account_id = ?1 AND date(replaced_at) = date('now')`,
      )
        .bind(user.id, `-${days} days`)
        .run();

    await save("tuesday"); // replaces "monday"
    await age(2);
    await save("today"); // replaces "tuesday"
    await age(1);
    // Each one replaces the whole text, so each keeps a backup.
    const flood = (i: number) => String.fromCharCode(97 + i).repeat(10);
    for (let i = 0; i < 20; i++) await save(flood(i));

    const texts = (await user.backups("a")).map((row) => row.text);
    expect(texts).toHaveLength(5);
    expect(texts.slice(0, 3)).toEqual(["monday", "tuesday", "today"]);
    expect(texts.at(-1)).toBe(flood(18));
  });

  it("holds an account's backups within their size", async () => {
    await setSetting("backup_storage_mb", 1);
    const user = await newAccount();
    let version = 0;
    // Twenty texts of 57 kB each, none sharing a character with the one before.
    const text = (i: number) => String.fromCharCode(0x1ea0 + i).repeat(19_000);
    for (let i = 0; i < 20; i++) ({ version } = await user.save("a", text(i), version));
    const row = await env.DB.prepare("SELECT SUM(size) AS bytes, COUNT(*) AS n FROM backups WHERE account_id = ?1")
      .bind(user.id)
      .first<{ bytes: number; n: number }>();
    expect(row!.bytes).toBeLessThanOrEqual(1024 * 1024);
    expect(row!.n).toBeGreaterThan(1);
    expect((await user.backups("a")).at(-1)!.text).toBe(text(18));
  });
});
