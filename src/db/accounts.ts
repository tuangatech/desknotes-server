// src/db/accounts.ts
// The token lookup, and the record of when and where an account and its computers were last seen.

import { fromSql } from "./time";

const HOUR_MS = 60 * 60 * 1000;

export interface Location {
  country: string | null;
  region: string | null;
  city: string | null;
}

export interface TokenOwner {
  account_id: string;
  status: "invited" | "active" | "suspended" | "deleting";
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

/** Writes what is new or over an hour old: the token's last use and the account's location. */
export async function noteSeen(
  db: D1Database,
  hash: string,
  owner: TokenOwner,
  computer: Computer,
  location: Location,
): Promise<void> {
  const old = (time: string | null) => !time || Date.now() - fromSql(time).getTime() > HOUR_MS;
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

  // A new account has a time but no location yet.
  if (old(owner.last_seen_at) || (owner.country === null && location.country !== null)) {
    statements.push(
      db
        .prepare(`UPDATE accounts SET last_seen_at = datetime('now'), country = ?2, region = ?3, city = ?4 WHERE id = ?1`)
        .bind(owner.account_id, location.country, location.region, location.city),
    );
  }

  if (statements.length > 0) await db.batch(statements);
}
