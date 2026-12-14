// src/db/presence.ts
// Who was in use lately (spec 8.2). At most 20 rows an account, written only when over 2 minutes old.

import type { AccountId } from "../auth/account-id";

const MAX_CLIENTS = 20;

export interface PresenceRow {
  client: string;
  active_at: string;
}

/** The account's rows, to go in a batch. */
export function presenceRows(db: D1Database, account: AccountId): D1PreparedStatement {
  return db.prepare("SELECT client, active_at FROM presence WHERE account_id = ?1").bind(account);
}

/** Notes that this client is in use. "" stands for a client that sent no id. */
export async function notePresence(db: D1Database, account: AccountId, client: string): Promise<void> {
  await db.batch([
    // A new id beyond the cap takes the oldest row, if that one is over 10 minutes old.
    db
      .prepare(
        `DELETE FROM presence
          WHERE account_id = ?1
            AND client = (SELECT client FROM presence WHERE account_id = ?1 ORDER BY active_at, client LIMIT 1)
            AND active_at < datetime('now', '-10 minutes')
            AND (SELECT COUNT(*) FROM presence WHERE account_id = ?1) >= ?3
            AND NOT EXISTS (SELECT 1 FROM presence WHERE account_id = ?1 AND client = ?2)`,
      )
      .bind(account, client, MAX_CLIENTS),
    db
      .prepare(
        `INSERT INTO presence (account_id, client)
         SELECT ?1, ?2
          WHERE (SELECT COUNT(*) FROM presence WHERE account_id = ?1) < ?3
             OR EXISTS (SELECT 1 FROM presence WHERE account_id = ?1 AND client = ?2)
         ON CONFLICT (account_id, client) DO UPDATE SET active_at = datetime('now')
          WHERE presence.active_at < datetime('now', '-2 minutes')`,
      )
      .bind(account, client, MAX_CLIENTS),
  ]);
}
