// src/db/jobs.ts
// The statements of the daily job (design 12.1). They work across accounts, so like db/admin.ts they
// never select a note's text or title. Each removes at most `rows` rows and says how many it did, so
// the job can repeat them until nothing is due.

/** The accounts to remove: past their deletion date, or empty and unused for 90 days. */
const DOOMED = `SELECT a.id FROM accounts a
  WHERE (a.status = 'deleting' AND a.delete_after <= datetime('now'))
     OR (a.status IN ('invited', 'active') AND a.last_seen_at < datetime('now', '-90 days')
         AND NOT EXISTS (SELECT 1 FROM notes n WHERE n.account_id = a.id AND n.size > 0)
         AND NOT EXISTS (SELECT 1 FROM backups b WHERE b.account_id = a.id))`;

/** A note deleted longer ago than ?2 says. */
const DUE_NOTE = "n.deleted_at IS NOT NULL AND n.deleted_at < datetime('now', ?2)";

const NO_BACKUPS = "NOT EXISTS (SELECT 1 FROM backups b WHERE b.account_id = n.account_id AND b.note_uid = n.uid)";

/** In the order they run: what depends on another's rows comes after it. */
/** `values` is how many of the three bound values the statement mentions: ?1 rows, ?2 a note's age when deleted, ?3 a backup's age. */
export const STEPS: readonly { name: string; sql: string; values: 1 | 2 | 3 }[] = [
  {
    name: "invites",
    sql: "DELETE FROM invites WHERE code_hash IN (SELECT code_hash FROM invites WHERE expires_at < datetime('now') LIMIT ?1)",
    values: 1,
  },
  {
    name: "presence",
    sql: `DELETE FROM presence WHERE (account_id, client) IN
            (SELECT account_id, client FROM presence WHERE active_at < datetime('now', '-1 day') LIMIT ?1)`,
    values: 1,
  },
  {
    name: "backups of deleted notes",
    sql: `DELETE FROM backups WHERE id IN (
            SELECT b.id FROM backups b JOIN notes n ON n.account_id = b.account_id AND n.uid = b.note_uid
             WHERE ${DUE_NOTE} LIMIT ?1)`,
    values: 2,
  },
  {
    name: "deleted notes",
    sql: `DELETE FROM notes WHERE rowid IN (
            SELECT n.rowid FROM notes n WHERE ${DUE_NOTE} AND ${NO_BACKUPS} LIMIT ?1)`,
    values: 2,
  },
  {
    // Older than ?3, but never a note's newest 3.
    name: "old backups",
    sql: `DELETE FROM backups WHERE id IN (
            SELECT b.id FROM backups b
             WHERE b.replaced_at < datetime('now', ?3)
               AND (SELECT COUNT(*) FROM backups newer
                     WHERE newer.account_id = b.account_id AND newer.note_uid = b.note_uid AND newer.id > b.id) >= 3
             LIMIT ?1)`,
    values: 3,
  },
  {
    name: "backups of removed accounts",
    sql: `DELETE FROM backups WHERE id IN (SELECT id FROM backups WHERE account_id IN (${DOOMED}) LIMIT ?1)`,
    values: 1,
  },
  {
    name: "notes of removed accounts",
    sql: `DELETE FROM notes WHERE rowid IN (
            SELECT n.rowid FROM notes n WHERE n.account_id IN (${DOOMED}) AND ${NO_BACKUPS} LIMIT ?1)`,
    values: 1,
  },
  {
    // The account's tokens, invitations, presence and sign-out records go with the row.
    name: "removed accounts",
    sql: `DELETE FROM accounts WHERE id IN (
            SELECT d.id FROM (${DOOMED}) d WHERE NOT EXISTS (SELECT 1 FROM notes n WHERE n.account_id = d.id) LIMIT ?1)`,
    values: 1,
  },
  {
    name: "sign-out records",
    sql: `DELETE FROM revoked_sessions WHERE (account_id, signed_in_at) IN
            (SELECT account_id, signed_in_at FROM revoked_sessions WHERE expires_at < CAST(strftime('%s', 'now') AS INTEGER) LIMIT ?1)`,
    values: 1,
  },
];

/** One round: every step once. The number of rows each removed, in the order of STEPS. */
export async function removeDue(
  db: D1Database,
  { rows, deletedDays, backupDays }: { rows: number; deletedDays: number; backupDays: number },
): Promise<number[]> {
  const values = [rows, `-${deletedDays} days`, `-${backupDays} days`];
  // A statement gets only the values it mentions: D1 refuses more values than a statement has places.
  const results = await db.batch(STEPS.map(({ sql, values: n }) => db.prepare(sql).bind(...values.slice(0, n))));
  return results.map((result) => result.meta.changes);
}

/** Notes when the job last finished. */
export async function markDone(db: D1Database): Promise<void> {
  await db
    .prepare(
      `INSERT INTO settings (name, value) VALUES ('daily_job_at', datetime('now'))
       ON CONFLICT (name) DO UPDATE SET value = excluded.value`,
    )
    .run();
}
