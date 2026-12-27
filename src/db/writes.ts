// src/db/writes.ts
// The count of an account's saves, colour changes and deletes of the day (UTC), spec 4.4.
//
// The limit is kept by the database, not by a read before the write: D1 runs one batch at a time, so
// requests that arrive together cannot all pass. A batch puts `writesLeft` in every statement that changes
// something and ends with the statement that counts the write, so each of them sees the same count.

import type { AccountId } from "../auth/account-id";

const TODAY = "IIF(writes_day = date('now'), writes_today, 0)";

/** A statement whose one row has `writes`, the number made today. */
export function writesToday(db: D1Database, account: AccountId): D1PreparedStatement {
  return db.prepare(`SELECT ${TODAY} AS writes FROM accounts WHERE id = ?1`).bind(account);
}

/**
 * A condition for a statement of a batch: the account has writes left today. `account` and `max` are
 * the placeholders ("?1") that hold the account's id and the limit. It must be checked before the
 * batch's own count is added, so the statement that counts goes last (see `countWrite`).
 */
export const writesLeft = (account: string, max: string): string =>
  `(SELECT ${TODAY} FROM accounts WHERE id = ${account}) < ${max}`;

const COUNT_WRITE = `UPDATE accounts
    SET writes_today = ${TODAY} + 1, writes_day = date('now')
  WHERE id = ?1 AND ${TODAY} < ?2`;

/** A statement that counts one write while there is room, to go last in the batch that makes it. */
export function countWrite(db: D1Database, account: AccountId, maxWrites: number): D1PreparedStatement {
  return db.prepare(COUNT_WRITE).bind(account, maxWrites);
}

/** The same, counting only when the note is there and not deleted. */
export function countWriteIfLive(db: D1Database, account: AccountId, uid: string, maxWrites: number): D1PreparedStatement {
  return db
    .prepare(`${COUNT_WRITE} AND EXISTS (SELECT 1 FROM notes WHERE account_id = ?1 AND uid = ?3 AND deleted_at IS NULL)`)
    .bind(account, maxWrites, uid);
}
