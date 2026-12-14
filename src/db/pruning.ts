// src/db/pruning.ts
// The count and size limits on backups (design 6.2), for the batch that adds a backup.
// src/notes/pruning.ts states the same rules.

import type { AccountId } from "../auth/account-id";

/** Removes the backups of one note beyond `max`: unprotected ones first, never the newest. */
export function pruneByCount(db: D1Database, account: AccountId, uid: string, max: number): D1PreparedStatement {
  return db
    .prepare(
      `WITH marked AS (
           SELECT id,
                  id = MAX(id) OVER () AS newest,
                  (replaced_at >= date('now', '-6 days')
                       AND id = MIN(id) OVER (PARTITION BY date(replaced_at))) AS protected
             FROM backups WHERE account_id = ?1 AND note_uid = ?2
       ),
       ranked AS (
           SELECT id, ROW_NUMBER() OVER (ORDER BY newest DESC, protected DESC, id DESC) AS place FROM marked
       )
       DELETE FROM backups WHERE id IN (SELECT id FROM ranked WHERE place > ?3)`,
    )
    .bind(account, uid, max);
}

/** Removes the account's backups beyond `bytes`, keeping each note's newest. */
export function pruneBySize(db: D1Database, account: AccountId, bytes: number): D1PreparedStatement {
  return db
    .prepare(
      `WITH marked AS (
           SELECT id, size,
                  id = MAX(id) OVER (PARTITION BY note_uid) AS newest,
                  (replaced_at >= date('now', '-6 days')
                       AND id = MIN(id) OVER (PARTITION BY note_uid, date(replaced_at))) AS protected
             FROM backups WHERE account_id = ?1
       ),
       ranked AS (
           SELECT id, newest,
                  SUM(size) OVER (ORDER BY newest DESC, protected DESC, id DESC) AS running
             FROM marked
       )
       DELETE FROM backups WHERE id IN (SELECT id FROM ranked WHERE running > ?2 AND NOT newest)`,
    )
    .bind(account, bytes);
}
