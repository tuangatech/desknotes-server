// src/db/writes.ts
// The count of an account's saves, colour changes and deletes of the day (UTC), spec 4.4.

import type { AccountId } from "../auth/account-id";

/** A statement whose one row has `writes`, the number made today. */
export function writesToday(db: D1Database, account: AccountId): D1PreparedStatement {
  return db
    .prepare("SELECT IIF(writes_day = date('now'), writes_today, 0) AS writes FROM accounts WHERE id = ?1")
    .bind(account);
}

const COUNT_WRITE = `UPDATE accounts
    SET writes_today = IIF(writes_day = date('now'), writes_today, 0) + 1, writes_day = date('now')
  WHERE id = ?1`;

/** A statement that counts one write, to go in the batch that makes it. */
export function countWrite(db: D1Database, account: AccountId): D1PreparedStatement {
  return db.prepare(COUNT_WRITE).bind(account);
}

/** The same, counting only when the note is there and not deleted. */
export function countWriteIfLive(db: D1Database, account: AccountId, uid: string): D1PreparedStatement {
  return db
    .prepare(`${COUNT_WRITE} AND EXISTS (SELECT 1 FROM notes WHERE account_id = ?1 AND uid = ?2 AND deleted_at IS NULL)`)
    .bind(account, uid);
}
