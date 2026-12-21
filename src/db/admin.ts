// What the admin pages ask and change, across accounts (spec 10, design 8.4). No statement here
// selects the text or title of a note.

import type { Status } from "./accounts";
import type { ComputerRow } from "./tokens";

export interface AdminAccount {
  id: string;
  email: string;
  status: Status;
  country: string | null;
  region: string | null;
  city: string | null;
  created_at: string;
  last_seen_at: string;
  terms_accepted_at: string | null;
  key_replaced_at: string | null;
  suspended_at: string | null;
  delete_after: string | null;
  deleted_by: "user" | "admin" | null;
  notes: number;
  /** Stored bytes of notes and backups. */
  bytes: number;
  computers: number;
}

const ACCOUNT = `SELECT a.id, a.email, a.status, a.country, a.region, a.city, a.created_at, a.last_seen_at,
       a.terms_accepted_at, a.key_replaced_at, a.suspended_at, a.delete_after, a.deleted_by,
       (SELECT COUNT(*) FROM notes n WHERE n.account_id = a.id AND n.deleted_at IS NULL) AS notes,
       (SELECT COALESCE(SUM(size), 0) FROM notes n WHERE n.account_id = a.id)
         + (SELECT COALESCE(SUM(size), 0) FROM backups b WHERE b.account_id = a.id) AS bytes,
       (SELECT COUNT(*) FROM tokens t WHERE t.account_id = a.id) AS computers
  FROM accounts a`;

export interface Filter {
  /** Part of an email address, or "". */
  search: string;
  status: Status | "";
  sort: "seen" | "storage";
}

export async function listAccounts(db: D1Database, { search, status, sort }: Filter): Promise<AdminAccount[]> {
  const order = sort === "storage" ? "bytes DESC, a.email" : "a.last_seen_at DESC, a.email";
  const { results } = await db
    .prepare(`${ACCOUNT} WHERE (?1 = '' OR instr(a.email, ?1) > 0) AND (?2 = '' OR a.status = ?2) ORDER BY ${order}`)
    .bind(search, status)
    .all<AdminAccount>();
  return results;
}

/** One account and its computers, or null. */
export async function adminAccount(db: D1Database, id: string) {
  const [account, computers] = await db.batch([
    db.prepare(`${ACCOUNT} WHERE a.id = ?1`).bind(id),
    db
      .prepare(
        `SELECT id, name, system, app_version, created_at, last_used_at FROM tokens
          WHERE account_id = ?1 ORDER BY created_at, rowid`,
      )
      .bind(id),
  ]);
  const found = account!.results[0] as AdminAccount | undefined;
  return found ? { account: found, computers: computers!.results as ComputerRow[] } : null;
}

/** A line of the admin log. `onlyIfChanged` leaves it out when the statement before changed nothing. */
function logged(db: D1Database, admin: string, action: string, account: string | null, onlyIfChanged = false) {
  const condition = onlyIfChanged ? " WHERE changes() > 0" : "";
  return db
    .prepare(`INSERT INTO admin_log (admin, action, account_id) SELECT ?1, ?2, ?3${condition}`)
    .bind(admin, action, account);
}

const linkFor = (db: D1Database, email: string, codeHash: string) =>
  db
    .prepare(
      `INSERT INTO invites (code_hash, account_id, expires_at)
       SELECT ?1, id, datetime('now', '+7 days') FROM accounts WHERE email = ?2
       ON CONFLICT (account_id) DO UPDATE
          SET code_hash = excluded.code_hash, expires_at = excluded.expires_at, created_at = datetime('now')`,
    )
    .bind(codeHash, email);

/**
 * A new account for the address, or a new link for the one it has, as `npm run invite` does. True
 * when the account is new.
 */
export async function inviteByEmail(
  db: D1Database,
  admin: string,
  { accountId, email, codeHash }: { accountId: string; email: string; codeHash: string },
): Promise<boolean> {
  const [made] = await db.batch([
    db.prepare("INSERT INTO accounts (id, email) VALUES (?1, ?2) ON CONFLICT (email) DO NOTHING").bind(accountId, email),
    linkFor(db, email, codeHash),
    db
      .prepare(
        `INSERT INTO admin_log (admin, action, account_id)
         SELECT ?1, IIF(id = ?3, 'Invited', 'New link'), id FROM accounts WHERE email = ?2`,
      )
      .bind(admin, email, accountId),
  ]);
  return made!.meta.changes > 0;
}

/** A new link for an account that is there. */
export async function newLink(db: D1Database, admin: string, account: AdminAccount, codeHash: string): Promise<void> {
  await db.batch([linkFor(db, account.email, codeHash), logged(db, admin, "New link", account.id)]);
}

export async function suspend(db: D1Database, admin: string, id: string): Promise<void> {
  await db.batch([
    db
      .prepare(
        `UPDATE accounts
            SET suspended_at = COALESCE(suspended_at, datetime('now')),
                status = IIF(status = 'deleting', 'deleting', 'suspended')
          WHERE id = ?1 AND (status = 'active' OR (status = 'deleting' AND suspended_at IS NULL))`,
      )
      .bind(id),
    logged(db, admin, "Suspended", id, true),
  ]);
}

/** Lifts a suspension, or undoes an admin's delete. A user's own delete stays. */
export async function reactivate(db: D1Database, admin: string, id: string): Promise<void> {
  await db.batch([
    db
      .prepare(
        `UPDATE accounts
            SET status = CASE WHEN status = 'deleting' AND deleted_by = 'user' THEN 'deleting'
                              WHEN key_hash IS NULL THEN 'invited' ELSE 'active' END,
                suspended_at = NULL,
                delete_after = CASE WHEN deleted_by = 'user' THEN delete_after END,
                deleted_by = CASE WHEN deleted_by = 'user' THEN deleted_by END
          WHERE id = ?1
            AND (status = 'suspended' OR (status = 'deleting' AND (deleted_by = 'admin' OR suspended_at IS NOT NULL)))`,
      )
      .bind(id),
    logged(db, admin, "Reactivated", id, true),
  ]);
}

export async function revokeAllTokens(db: D1Database, admin: string, id: string): Promise<void> {
  await db.batch([
    db.prepare("DELETE FROM tokens WHERE account_id = ?1").bind(id),
    logged(db, admin, "Revoked all tokens", id),
  ]);
}

/** The account is removed by the next daily run, and the user cannot cancel. An unused link stops working. */
export async function adminDelete(db: D1Database, admin: string, id: string): Promise<void> {
  await db.batch([
    db
      .prepare(
        `UPDATE accounts
            SET suspended_at = IIF(status = 'suspended', COALESCE(suspended_at, datetime('now')), suspended_at),
                status = 'deleting', deleted_by = 'admin',
                delete_after = datetime('now')
          WHERE id = ?1 AND NOT (status = 'deleting' AND deleted_by = 'admin')`,
      )
      .bind(id),
    logged(db, admin, "Deleted", id, true),
    db.prepare("DELETE FROM invites WHERE account_id = ?1").bind(id),
  ]);
}

export interface Dashboard {
  /** Bytes of the database, as D1 reports them. */
  databaseBytes: number;
  lastDailyJob: string | null;
  states: { status: Status; n: number }[];
  totals: {
    new7: number;
    new30: number;
    active1: number;
    active7: number;
    active30: number;
    notes: number;
    focus: number;
    reminders: number;
    bytes: number;
  };
  systems: { system: string | null; app_version: string | null; n: number }[];
  places: { country: string | null; region: string | null; n: number }[];
  largest: { id: string; email: string; bytes: number }[];
}

export async function dashboard(db: D1Database): Promise<Dashboard> {
  const since = (column: string, days: number) => `COUNT(*) FILTER (WHERE ${column} >= datetime('now', '-${days} days'))`;
  const used = "CASE WHEN terms_accepted_at IS NOT NULL THEN last_seen_at END";
  const [states, totals, systems, places, largest, job] = await db.batch([
    db.prepare("SELECT status, COUNT(*) AS n FROM accounts GROUP BY status"),
    db.prepare(
      `SELECT ${since("created_at", 7)} AS new7, ${since("created_at", 30)} AS new30,
              ${since(used, 1)} AS active1, ${since(used, 7)} AS active7, ${since(used, 30)} AS active30,
              (SELECT COUNT(*) FROM notes WHERE deleted_at IS NULL) AS notes,
              (SELECT COUNT(*) FROM notes WHERE deleted_at IS NULL AND kind = 'focus') AS focus,
              (SELECT COUNT(*) FROM notes WHERE deleted_at IS NULL AND kind = 'reminder') AS reminders,
              (SELECT COALESCE(SUM(size), 0) FROM notes) + (SELECT COALESCE(SUM(size), 0) FROM backups) AS bytes
         FROM accounts`,
    ),
    db.prepare("SELECT system, app_version, COUNT(*) AS n FROM tokens GROUP BY system, app_version ORDER BY n DESC"),
    db.prepare(
      `SELECT country, region, COUNT(*) AS n FROM accounts WHERE terms_accepted_at IS NOT NULL
        GROUP BY country, region ORDER BY n DESC, country, region`,
    ),
    db.prepare(`SELECT id, email, bytes FROM (${ACCOUNT}) WHERE bytes > 0 ORDER BY bytes DESC, email LIMIT 10`),
    db.prepare("SELECT value FROM settings WHERE name = 'daily_job_at'"),
  ]);
  return {
    databaseBytes: job!.meta.size_after,
    lastDailyJob: (job!.results[0] as { value: string } | undefined)?.value ?? null,
    states: states!.results as Dashboard["states"],
    totals: totals!.results[0] as Dashboard["totals"],
    systems: systems!.results as Dashboard["systems"],
    places: places!.results as Dashboard["places"],
    largest: largest!.results as Dashboard["largest"],
  };
}

/** How many computers have a token, and how many accounts they belong to. */
export async function fleet(db: D1Database): Promise<{ computers: number; accounts: number }> {
  const row = await db
    .prepare("SELECT COUNT(*) AS computers, COUNT(DISTINCT account_id) AS accounts FROM tokens")
    .first<{ computers: number; accounts: number }>();
  return row ?? { computers: 0, accounts: 0 };
}

export async function settingRows(db: D1Database): Promise<{ name: string; value: string }[]> {
  const { results } = await db.prepare("SELECT name, value FROM settings").all<{ name: string; value: string }>();
  return results;
}

export interface SettingChange {
  name: string;
  /** Null when the value is the default again: the row is removed. */
  store: string | null;
  from: string;
  to: string;
}

export async function saveSettings(db: D1Database, admin: string, changes: SettingChange[]): Promise<void> {
  if (changes.length === 0) return;
  await db.batch(
    changes.flatMap(({ name, store, from, to }) => [
      store === null
        ? db.prepare("DELETE FROM settings WHERE name = ?1").bind(name)
        : db.prepare("INSERT OR REPLACE INTO settings (name, value) VALUES (?1, ?2)").bind(name, store),
      logged(db, admin, `Changed ${name} from ${from || "none"} to ${to || "none"}`, null),
    ]),
  );
}

export interface LogLine {
  at: string;
  admin: string;
  action: string;
  account_id: string | null;
  email: string | null;
}

/** The newest 200 lines. */
export async function adminLog(db: D1Database): Promise<LogLine[]> {
  const { results } = await db
    .prepare(
      `SELECT l.at, l.admin, l.action, l.account_id, a.email
         FROM admin_log l LEFT JOIN accounts a ON a.id = l.account_id
        ORDER BY l.id DESC LIMIT 200`,
    )
    .all<LogLine>();
  return results;
}
