// src/db/export.ts
// What a user can take with them (spec 9.2): the account, every note, deleted ones too, and every
// backup. Never a hash. In small pieces, to stay within the CPU limit.

import type { AccountId } from "../auth/account-id";
import { focusFrom } from "../notes/focus";
import { focusRow, type FocusRow } from "./focus";
import type { Kind, Store } from "./notes";

/** Backups in one reply. */
export const BACKUP_PAGE = 5;

export interface ExportedNote {
  uid: string;
  kind: Kind;
  color: string | null;
  version: number;
  device: string | null;
  chars: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export interface ExportedBackup {
  id: number;
  version: number;
  device: string | null;
  chars: number;
  saved_at: string;
  replaced_at: string;
  content: string;
}

const NOTE_FIELDS = "uid, kind, color, version, device, chars, created_at, updated_at, deleted_at";

/** The account, its computers, and every note without its text. */
export async function exportOverview(account: AccountId, db: D1Database) {
  const [own, computers, notes, focus] = await db.batch([
    db
      .prepare(
        `SELECT id, email, status, created_at, terms_accepted_at, last_seen_at, key_replaced_at,
                country, region, city
           FROM accounts WHERE id = ?1`,
      )
      .bind(account),
    db
      .prepare(
        `SELECT name, system, app_version, created_at, last_used_at FROM tokens
          WHERE account_id = ?1 ORDER BY created_at, rowid`,
      )
      .bind(account),
    db
      .prepare(
        `SELECT ${NOTE_FIELDS},
                (SELECT COUNT(*) FROM backups b WHERE b.account_id = ?1 AND b.note_uid = notes.uid) AS backups
           FROM notes WHERE account_id = ?1 ORDER BY created_at, uid`,
      )
      .bind(account),
    focusRow(db, account),
  ]);
  return {
    account: {
      ...(own!.results[0] as Record<string, string | null>),
      focus: focusFrom((focus!.results[0] as FocusRow | undefined) ?? {}),
    },
    computers: computers!.results,
    notes: notes!.results as (ExportedNote & { backups: number })[],
  };
}

/** One note with its text, deleted or not, or null. */
export async function exportNote(
  account: AccountId,
  { db, cipher }: Store,
  uid: string,
): Promise<(ExportedNote & { content: string }) | null> {
  const row = await db
    .prepare(`SELECT ${NOTE_FIELDS}, content FROM notes WHERE account_id = ?1 AND uid = ?2`)
    .bind(account, uid)
    .first<ExportedNote & { content: string }>();
  return row && { ...row, content: await cipher.decrypt(account, uid, "text", row.content) };
}

/** The next backups of one note after an id, oldest first, or null when there is no such note. */
export async function exportBackups(
  account: AccountId,
  { db, cipher }: Store,
  uid: string,
  after: number,
): Promise<{ backups: ExportedBackup[]; next: number | null } | null> {
  const [note, backups] = await db.batch([
    db.prepare("SELECT 1 FROM notes WHERE account_id = ?1 AND uid = ?2").bind(account, uid),
    db
      .prepare(
        `SELECT id, version, device, chars, saved_at, replaced_at, content FROM backups
          WHERE account_id = ?1 AND note_uid = ?2 AND id > ?3 ORDER BY id LIMIT ?4`,
      )
      .bind(account, uid, after, BACKUP_PAGE),
  ]);
  if (note!.results.length === 0) return null;
  const rows = backups!.results as ExportedBackup[];
  return {
    backups: await Promise.all(
      rows.map(async (row) => ({ ...row, content: await cipher.decrypt(account, uid, "text", row.content) })),
    ),
    // A full page may have more behind it.
    next: rows.length === BACKUP_PAGE ? rows[rows.length - 1]!.id : null,
  };
}
