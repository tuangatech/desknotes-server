// src/db/usage.ts
// What an account takes up, as the account page shows it. Counts and sizes only.

import type { AccountId } from "../auth/account-id";

export interface Usage {
  /** Notes that are not deleted. */
  notes: number;
  /** Stored bytes of all notes, deleted ones included (spec 4.4). */
  noteBytes: number;
  backupBytes: number;
}

/** The account's counts and sizes. */
export async function storageUsed(db: D1Database, account: AccountId): Promise<Usage> {
  const [notes, backups] = await db.batch<Record<string, number>>([
    db
      .prepare(
        `SELECT COUNT(*) FILTER (WHERE deleted_at IS NULL) AS live, COALESCE(SUM(size), 0) AS bytes
           FROM notes WHERE account_id = ?1`,
      )
      .bind(account),
    db.prepare("SELECT COALESCE(SUM(size), 0) AS bytes FROM backups WHERE account_id = ?1").bind(account),
  ]);
  return {
    notes: notes!.results[0]!["live"]!,
    noteBytes: notes!.results[0]!["bytes"]!,
    backupBytes: backups!.results[0]!["bytes"]!,
  };
}
