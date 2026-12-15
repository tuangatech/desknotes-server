// src/jobs/daily.ts
// The daily job (design 12.1, spec 12): removes what is due, in rounds of bounded statements, and notes
// the time only when a round found nothing left. Safe to run twice.

import type { NoteCipher } from "../db/crypto";
import { markDone, removeDue, STEPS } from "../db/jobs";
import { loadSettings } from "../db/settings";
import { reencrypt, type ReencryptResult } from "./reencrypt";

/** Rows a statement removes in one round. */
export const ROWS_PER_STATEMENT = 500;
/**
 * Rounds in one run: each is one D1 call. On staging 3 rounds took 7 ms of CPU against the free plan's 10,
 * so a run stops at 6 and the next night carries on (design 12.1).
 */
export const MAX_ROUNDS = 6;
/** Backups older than this are removed, except each note's newest 3 (spec 7.4). */
const BACKUP_DAYS = 90;

export interface DailyResult {
  /** Whether a round found nothing due. A run that stopped at its budget has not finished. */
  finished: boolean;
  rounds: number;
  /** Rows removed, by step. */
  removed: Record<string, number>;
  /** Only while a newer note key is set: rows moved to it in this run, and rows still under an older one. */
  reencrypted?: ReencryptResult;
}

/**
 * One run of the job. `rounds` and `rows` can be lowered, to test a backlog. With a `cipher`, the run ends by
 * moving a few rows to the newest note key (design 8.5); without one, notes are not touched.
 */
export async function runDaily(
  db: D1Database,
  {
    rounds = MAX_ROUNDS,
    rows = ROWS_PER_STATEMENT,
    cipher,
    keyRows,
    keyChars,
  }: { rounds?: number; rows?: number; cipher?: NoteCipher; keyRows?: number; keyChars?: number } = {},
): Promise<DailyResult> {
  const { deleted_days } = await loadSettings(db);
  const removed = Object.fromEntries(STEPS.map(({ name }) => [name, 0]));
  let finished = false;
  let made = 0;

  while (made < rounds && !finished) {
    const counts = await removeDue(db, { rows, deletedDays: deleted_days, backupDays: BACKUP_DAYS });
    made++;
    STEPS.forEach(({ name }, i) => (removed[name]! += counts[i]!));
    finished = counts.every((count) => count === 0);
  }

  // Last, and only when nothing was left: the dashboard warns when this is old.
  if (finished) await markDone(db);
  // After the deletions, so that a key problem cannot hold them back.
  let reencrypted: ReencryptResult | undefined;
  let failure: unknown;
  if (cipher) {
    try {
      const result = await reencrypt(db, cipher, keyRows, keyChars);
      // Nothing is printed while only key 1 exists.
      if (cipher.newestKey() > 1) reencrypted = result;
    } catch (error) {
      failure = error;
    }
  }

  // Counts only: no id, address or text.
  console.log(JSON.stringify({ job: "daily", finished, rounds: made, removed, ...(reencrypted && { reencrypted }) }));
  if (failure) throw failure;
  return { finished, rounds: made, removed, ...(reencrypted && { reencrypted }) };
}
