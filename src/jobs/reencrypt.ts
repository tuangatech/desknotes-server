// src/jobs/reencrypt.ts
// Moving the notes to a new key (design 8.5): rows still under an older NOTE_KEY_n are decrypted and
// encrypted again with the newest, a few at a time, as a step of the daily job. This is the one job
// step that reads note text: it holds it in memory only, never logs it, and writes it back only if the
// row is exactly as it was read.

import { accountIdFromCredential } from "../auth/account-id";
import { prefixesOf, type NoteCipher } from "../db/crypto";

/** Rows in one run: their text is decrypted in the Worker, so the free plan's CPU time bounds it (design 12.1). */
export const REENCRYPT_ROWS = 20;
/**
 * Stored characters (text and title) in one run. On staging a run with four backups of a 19 000-character note
 * took 17 ms of CPU, and 20 small rows 8 ms, so big rows are what costs. A run always takes at least one row.
 */
export const REENCRYPT_CHARS = 40_000;

export interface ReencryptResult {
  /** Rows now under the newest key. */
  done: number;
  /** Rows still under an older key. */
  left: number;
}

/**
 * A row is under an older key when its text or title does not start with one of the newest key's 16
 * prefixes, bound to the places from `first`. Empty text is stored as "" and is under none.
 */
function older(first: number): string {
  const places = Array.from({ length: 16 }, (_, i) => `?${first + i}`).join(", ");
  return `((content <> '' AND substr(content, 1, 2) NOT IN (${places}))
       OR (title <> '' AND substr(title, 1, 2) NOT IN (${places})))`;
}

interface Row {
  account_id: string;
  /** The note's uid, or for a backup the uid of its note. */
  uid: string;
  content: string;
  title: string;
}

/** The same text under the newest key. Empty stays empty. */
async function sealed(cipher: NoteCipher, row: Row, field: "text" | "title"): Promise<[string, string]> {
  const stored = field === "text" ? row.content : row.title;
  // The row is its own credential here: each is opened with the account id it was sealed for, so a
  // row whose bytes belong to another account or note still fails to decrypt and is left alone.
  const account = accountIdFromCredential(row.account_id);
  return [stored, await cipher.encrypt(account, row.uid, field, await cipher.decrypt(account, row.uid, field, stored))];
}

/** Rows still under an older key than `newest`, notes and backups. */
export async function countOlder(db: D1Database, newest: number): Promise<number> {
  const prefixes = prefixesOf(newest);
  const count = (table: string) => db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${older(1)}`).bind(...prefixes);
  const [notes, backups] = await db.batch<{ n: number }>([count("notes"), count("backups")]);
  return notes!.results[0]!.n + backups!.results[0]!.n;
}

/**
 * Moves up to `rows` rows to the newest key. A row that changed since it was read is left for the
 * next run. A row that cannot be decrypted (its key is gone) is left too, and makes the run fail at
 * the end, after the others were written, so the owner sees it.
 */
export async function reencrypt(
  db: D1Database,
  cipher: NoteCipher,
  rows = REENCRYPT_ROWS,
  chars = REENCRYPT_CHARS,
): Promise<ReencryptResult> {
  const newest = cipher.newestKey();
  // Key 1 is the first: nothing can be under an older one.
  if (newest === 1) return { done: 0, left: 0 };

  const prefixes = prefixesOf(newest);
  const notes = await db
    .prepare(`SELECT account_id, uid, content, title FROM notes WHERE ${older(2)} LIMIT ?1`)
    .bind(rows, ...prefixes)
    .all<Row>();
  const backups =
    notes.results.length < rows
      ? await db
          .prepare(`SELECT id, account_id, note_uid AS uid, content, title FROM backups WHERE ${older(2)} LIMIT ?1`)
          .bind(rows - notes.results.length, ...prefixes)
          .all<Row & { id: number }>()
      : { results: [] as (Row & { id: number })[] };

  const writes: D1PreparedStatement[] = [];
  let unreadable = 0;
  const attempt = async (row: Row, write: (text: [string, string], title: [string, string]) => D1PreparedStatement) => {
    try {
      writes.push(write(await sealed(cipher, row, "text"), await sealed(cipher, row, "title")));
    } catch {
      unreadable++;
    }
  };
  // Rows are taken in order until the run's share of text is used; the rest wait for the next run.
  let used = 0;
  const fits = (row: Row) => {
    const size = row.content.length + row.title.length;
    if (used > 0 && used + size > chars) return false;
    used += size;
    return true;
  };
  for (const row of notes.results) {
    if (!fits(row)) break;
    await attempt(row, ([oldText, text], [oldTitle, title]) =>
      db
        .prepare(
          `UPDATE notes SET content = ?3, title = ?4
            WHERE account_id = ?1 AND uid = ?2 AND content = ?5 AND title = ?6`,
        )
        .bind(row.account_id, row.uid, text, title, oldText, oldTitle),
    );
  }
  for (const row of backups.results) {
    if (!fits(row)) break;
    await attempt(row, ([oldText, text], [oldTitle, title]) =>
      db
        .prepare("UPDATE backups SET content = ?2, title = ?3 WHERE id = ?1 AND content = ?4 AND title = ?5")
        .bind(row.id, text, title, oldText, oldTitle),
    );
  }

  const changes = writes.length > 0 ? (await db.batch(writes)).reduce((sum, result) => sum + result.meta.changes, 0) : 0;
  const left = await countOlder(db, newest);
  if (unreadable > 0) throw new Error(`${unreadable} rows could not be decrypted with the keys that are set`);
  return { done: changes, left };
}
