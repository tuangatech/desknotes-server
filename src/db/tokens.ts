// src/db/tokens.ts
// The computer tokens of one account: list, make and revoke (spec 4.2). Never returns a hash.

import type { AccountId } from "../auth/account-id";

export interface ComputerRow {
  id: string;
  name: string;
  system: string | null;
  app_version: string | null;
  created_at: string;
  last_used_at: string | null;
}

/** The account's computers, oldest first. */
export async function listComputers(db: D1Database, account: AccountId): Promise<ComputerRow[]> {
  const { results } = await db
    .prepare(
      `SELECT id, name, system, app_version, created_at, last_used_at FROM tokens
        WHERE account_id = ?1 ORDER BY created_at, rowid`,
    )
    .bind(account)
    .all<ComputerRow>();
  return results;
}

/** Stores a token's hash. False when the account has `max` already: the count and insert are one statement. */
export async function addToken(
  db: D1Database,
  account: AccountId,
  { id, hash, name }: { id: string; hash: string; name: string },
  max: number,
): Promise<boolean> {
  const result = await db
    .prepare(
      `INSERT INTO tokens (hash, id, account_id, name)
       SELECT ?1, ?2, ?3, ?4 WHERE (SELECT COUNT(*) FROM tokens WHERE account_id = ?3) < ?5`,
    )
    .bind(hash, id, account, name, max)
    .run();
  return result.meta.changes > 0;
}

/** Removes a token of this account. False when it has none with this id. */
export async function revokeToken(db: D1Database, account: AccountId, id: string): Promise<boolean> {
  const result = await db.prepare("DELETE FROM tokens WHERE id = ?1 AND account_id = ?2").bind(id, account).run();
  return result.meta.changes > 0;
}

/** Whether a computer of this account has ever made a request. */
export async function hasConnected(db: D1Database, account: AccountId): Promise<boolean> {
  const row = await db
    .prepare("SELECT 1 FROM tokens WHERE account_id = ?1 AND last_used_at IS NOT NULL LIMIT 1")
    .bind(account)
    .first();
  return row !== null;
}
