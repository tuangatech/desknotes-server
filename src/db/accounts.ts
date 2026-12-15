// src/db/accounts.ts
// Accounts: who a credential belongs to, when and where they were last seen, the account key,
// signing out everywhere and deletion.

import type { AccountId } from "../auth/account-id";
import { fromSql } from "./time";

const HOUR_MS = 60 * 60 * 1000;

/** Days between asking for a delete and the removal (spec 4.3). */
export const DELETE_DAYS = 7;

export type Status = "invited" | "active" | "suspended" | "deleting";

export interface Location {
  country: string | null;
  region: string | null;
  city: string | null;
}

export interface Account {
  id: string;
  email: string;
  status: Status;
  session_version: number;
  delete_after: string | null;
  deleted_by: "user" | "admin" | null;
  key_replaced_at: string | null;
  last_seen_at: string;
  country: string | null;
}

export interface TokenOwner {
  account_id: string;
  status: Status;
  last_seen_at: string;
  country: string | null;
  last_used_at: string | null;
  app_version: string | null;
  system: string | null;
}

export interface Computer {
  appVersion: string | null;
  system: string | null;
}

/** The token with this hash and its account, or null. */
export function findToken(db: D1Database, hash: string): Promise<TokenOwner | null> {
  return db
    .prepare(
      `SELECT a.id AS account_id, a.status, a.last_seen_at, a.country, t.last_used_at, t.app_version, t.system
         FROM tokens t JOIN accounts a ON a.id = t.account_id
        WHERE t.hash = ?1`,
    )
    .bind(hash)
    .first<TokenOwner>();
}

/** The account a session cookie names, or null. Null too when that sign-in was ended by Sign out. */
export function findAccount(db: D1Database, id: string, signedInAt: number): Promise<Account | null> {
  return db
    .prepare(
      `SELECT id, email, status, session_version, delete_after, deleted_by, key_replaced_at, last_seen_at, country
         FROM accounts
        WHERE id = ?1
          AND NOT EXISTS (SELECT 1 FROM revoked_sessions r WHERE r.account_id = ?1 AND r.signed_in_at = ?2)`,
    )
    .bind(id, signedInAt)
    .first<Account>();
}

/** The account whose key has this hash, or null. */
export function findKey(db: D1Database, hash: string): Promise<{ id: string; session_version: number } | null> {
  return db
    .prepare("SELECT id, session_version FROM accounts WHERE key_hash = ?1 AND status <> 'invited'")
    .bind(hash)
    .first<{ id: string; session_version: number }>();
}

/** Whether a time is missing or over an hour old. */
const old = (time: string | null): boolean => !time || Date.now() - fromSql(time).getTime() > HOUR_MS;

/** The write of the account's last use and location, or null when it is recent enough. */
function seen(
  db: D1Database,
  id: string,
  owner: { last_seen_at: string; country: string | null },
  location: Location,
): D1PreparedStatement | null {
  // A new account has a time but no location yet.
  if (!old(owner.last_seen_at) && !(owner.country === null && location.country !== null)) return null;
  return db
    .prepare("UPDATE accounts SET last_seen_at = datetime('now'), country = ?2, region = ?3, city = ?4 WHERE id = ?1")
    .bind(id, location.country, location.region, location.city);
}

/** Writes what is new or over an hour old: the token's last use and the account's location. */
export async function noteSeen(
  db: D1Database,
  hash: string,
  owner: TokenOwner,
  computer: Computer,
  location: Location,
): Promise<void> {
  const statements: D1PreparedStatement[] = [];

  const changed =
    (computer.appVersion !== null && computer.appVersion !== owner.app_version) ||
    (computer.system !== null && computer.system !== owner.system);
  if (changed || old(owner.last_used_at)) {
    statements.push(
      db
        .prepare(
          `UPDATE tokens SET last_used_at = datetime('now'),
                  app_version = COALESCE(?2, app_version), system = COALESCE(?3, system)
            WHERE hash = ?1`,
        )
        .bind(hash, computer.appVersion, computer.system),
    );
  }

  const account = seen(db, owner.account_id, owner, location);
  if (account) statements.push(account);

  if (statements.length > 0) await db.batch(statements);
}

/** The same for a browser, which has no token. */
export async function noteVisit(db: D1Database, account: Account, location: Location): Promise<void> {
  await seen(db, account.id, account, location)?.run();
}

/**
 * Stores a new account key and ends every other session. `version` is the session's, so an old
 * session changes nothing. Returns the new session_version, or null.
 */
export function replaceKey(db: D1Database, account: AccountId, version: number, hash: string): Promise<number | null> {
  return db
    .prepare(
      `UPDATE accounts SET key_hash = ?3, session_version = session_version + 1
        WHERE id = ?1 AND session_version = ?2 AND status = 'active'
       RETURNING session_version`,
    )
    .bind(account, version, hash)
    .first<number>("session_version");
}

/**
 * Ends one sign-in: this cookie and every renewal of it. The row is kept 30 days, the longest a cookie
 * made before now can live: a copy renewed just before sign-out expires within that time.
 */
export async function revokeSession(db: D1Database, account: string, signedInAt: number, expiresAt: number): Promise<void> {
  await db
    .prepare(
      `INSERT OR IGNORE INTO revoked_sessions (account_id, signed_in_at, expires_at)
       SELECT id, ?2, ?3 FROM accounts WHERE id = ?1`,
    )
    .bind(account, signedInAt, expiresAt)
    .run();
}

/** Signs out every browser. Computer tokens keep working. */
export async function endSessions(db: D1Database, account: AccountId): Promise<void> {
  await db.prepare("UPDATE accounts SET session_version = session_version + 1 WHERE id = ?1").bind(account).run();
}

/** The user asks for the account to be deleted. A suspension is kept, so cancelling cannot lift it. */
export async function requestDelete(db: D1Database, account: AccountId): Promise<void> {
  await db
    .prepare(
      `UPDATE accounts
          SET suspended_at = IIF(status = 'suspended', COALESCE(suspended_at, datetime('now')), suspended_at),
              status = 'deleting', delete_after = datetime('now', ?2), deleted_by = 'user'
        WHERE id = ?1 AND status IN ('active', 'suspended')`,
    )
    .bind(account, `+${DELETE_DAYS} days`)
    .run();
}

/** The user takes back their own delete. False after an admin's delete. */
export async function cancelDelete(db: D1Database, account: AccountId): Promise<boolean> {
  const result = await db
    .prepare(
      `UPDATE accounts
          SET status = IIF(suspended_at IS NULL, 'active', 'suspended'), delete_after = NULL, deleted_by = NULL
        WHERE id = ?1 AND status = 'deleting' AND deleted_by = 'user'`,
    )
    .bind(account)
    .run();
  return result.meta.changes > 0;
}
