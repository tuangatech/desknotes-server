// src/jobs/daily.ts
// The daily job (design 12.1, spec 12): removes what is due, in rounds of bounded statements, and notes
// the time only when a round found nothing left. Safe to run twice.

import { markDone, removeDue, STEPS } from "../db/jobs";
import { loadSettings } from "../db/settings";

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
}

/** One run of the job. `rounds` and `rows` can be lowered, to test a backlog. */
export async function runDaily(
  db: D1Database,
  { rounds = MAX_ROUNDS, rows = ROWS_PER_STATEMENT }: { rounds?: number; rows?: number } = {},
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
  // Counts only: no id, address or text.
  console.log(JSON.stringify({ job: "daily", finished, rounds: made, removed }));
  return { finished, rounds: made, removed };
}
