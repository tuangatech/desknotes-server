// src/db/save.ts
// Saving a note (spec 6.4 and 7, design 6). D1 has no interactive transactions, so the server does
// not lock: it writes only while the note is still at the version it read, and otherwise reads again.

import type { AccountId } from "../auth/account-id";
import { FOCUS_UID, isFixed, kindFor, REMINDERS_UID } from "../notes/fixed";
import { worthKeeping } from "../notes/history";
import { countChars, isBlank, titleOf } from "../notes/text";
import { MB, type Settings } from "../settings";
import type { Kind, Store } from "./notes";
import { pruneByCount, pruneBySize } from "./pruning";
import { fromSql } from "./time";
import { countWrite, writesLeft, writesToday } from "./writes";

const TRIES = 3;

/** The notes that count towards the limit: the fixed Focus and Reminders are the account's own, and do not. */
const COUNTED = `uid NOT IN ('${FOCUS_UID}', '${REMINDERS_UID}')`;

export interface Save {
  uid: string;
  /** Checked, with LF line endings. */
  content: string;
  /** The version the text was based on, 0 if never synced. */
  baseVersion: number;
  device: string | null;
  /** Counts only when this save creates the note. */
  kind: Kind;
}

export type SaveResult =
  | { ok: true; version: number; updated_at: string | null; conflict: boolean; backup_id: number | null }
  | {
      ok: false;
      reason: "daily-limit" | "too-long" | "storage-full" | "note-limit" | "too-many-deleted" | "no-such-note";
    };

type Limits = Pick<
  Settings,
  "max_notes" | "max_note_chars" | "max_backups" | "max_writes_day" | "note_storage_mb" | "backup_storage_mb"
>;

interface Current {
  content: string;
  chars: number;
  version: number;
  size: number;
  updated_at: string;
}

/** A save that changed nothing, or stored a text without keeping the one it replaced. */
const saved = (version: number, updated_at: string | null): SaveResult => ({
  ok: true,
  version,
  updated_at,
  conflict: false,
  backup_id: null,
});

/** What the save is decided on, read in one go. */
async function read(account: AccountId, db: D1Database, uid: string) {
  const [writes, note, newest, stored] = await db.batch([
    writesToday(db, account),
    db
      .prepare("SELECT content, chars, version, size, updated_at FROM notes WHERE account_id = ?1 AND uid = ?2")
      .bind(account, uid),
    db
      .prepare(
        "SELECT chars, replaced_at FROM backups WHERE account_id = ?1 AND note_uid = ?2 ORDER BY id DESC LIMIT 1",
      )
      .bind(account, uid),
    db.prepare("SELECT COALESCE(SUM(size), 0) AS bytes FROM notes WHERE account_id = ?1").bind(account),
  ]);
  const backup = newest!.results[0] as { chars: number; replaced_at: string } | undefined;
  return {
    writes: (writes!.results[0] as { writes: number } | undefined)?.writes ?? 0,
    current: note!.results[0] as Current | undefined,
    newest: backup ? { chars: backup.chars, replacedAt: fromSql(backup.replaced_at) } : null,
    bytes: (stored!.results[0] as { bytes: number }).bytes,
  };
}

/** Why a new note was not stored, or null when another request has made it meanwhile. */
async function refusal(account: AccountId, db: D1Database, uid: string, maxNotes: number) {
  const counts = await db
    .prepare(
      `SELECT COUNT(*) FILTER (WHERE ${COUNTED}) AS total,
              COUNT(*) FILTER (WHERE deleted_at IS NULL AND ${COUNTED}) AS live,
              COUNT(*) FILTER (WHERE uid = ?2) AS same
         FROM notes WHERE account_id = ?1`,
    )
    .bind(account, uid)
    .first<{ total: number; live: number; same: number }>();
  if (!counts || counts.same > 0 || isFixed(uid)) return null;
  if (counts.live >= maxNotes) return "note-limit";
  return counts.total >= 3 * maxNotes ? "too-many-deleted" : null;
}

/** Stores the text of one note of one account. */
export async function saveNote(
  account: AccountId,
  { db, cipher }: Store,
  { uid, content, baseVersion, device, kind }: Save,
  limits: Limits,
): Promise<SaveResult> {
  const chars = countChars(content);
  const room = limits.note_storage_mb * MB;

  for (let attempt = 0; attempt < TRIES; attempt++) {
    const { writes, current, newest, bytes } = await read(account, db, uid);
    if (writes >= limits.max_writes_day) return { ok: false, reason: "daily-limit" };
    // A text that is too long already may still be saved while it does not grow.
    if (chars > limits.max_note_chars && chars > (current?.chars ?? 0)) return { ok: false, reason: "too-long" };

    let old = "";
    if (current) {
      old = await cipher.decrypt(account, uid, "text", current.content);
      if (old === content) return saved(current.version, current.updated_at);
    } else if (isBlank(content)) {
      return baseVersion > 0 ? { ok: false, reason: "no-such-note" } : saved(0, null);
    }

    const sealed = await cipher.encrypt(account, uid, "text", content);
    const title = await cipher.encrypt(account, uid, "title", titleOf(content));
    const before = current?.size ?? 0;
    if (sealed.length > before && bytes - before + sealed.length > room) return { ok: false, reason: "storage-full" };

    if (!current) {
      const [inserted] = await db.batch<{ version: number; updated_at: string }>([
        db
          .prepare(
            `INSERT INTO notes (account_id, uid, content, title, chars, device, kind)
             SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7
              WHERE ${writesLeft("?1", "?10")}
                AND (?9 = 1
                 OR ((SELECT COUNT(*) FROM notes WHERE account_id = ?1 AND deleted_at IS NULL AND ${COUNTED}) < ?8
                 AND (SELECT COUNT(*) FROM notes WHERE account_id = ?1 AND ${COUNTED}) < 3 * ?8))
             ON CONFLICT (account_id, uid) DO NOTHING
             RETURNING version, updated_at`,
          )
          // "main" is always a plain note, and the fixed Focus and Reminders are of their own kind.
          .bind(
            account,
            uid,
            sealed,
            title,
            chars,
            device,
            kindFor(uid, kind),
            limits.max_notes,
            isFixed(uid) ? 1 : 0,
            limits.max_writes_day,
          ),
        countWrite(db, account, limits.max_writes_day),
      ]);
      const row = inserted!.results[0];
      if (row) return saved(row.version, row.updated_at);
      const reason = await refusal(account, db, uid, limits.max_notes);
      if (reason) return { ok: false, reason };
      continue;
    }

    const stale = baseVersion !== current.version;
    const keep = worthKeeping({ oldText: old, newText: content, stale, newest, now: new Date() });
    const backup = db
      .prepare(
        `INSERT INTO backups (account_id, note_uid, content, title, chars, version, device, saved_at)
         SELECT account_id, uid, content, title, chars, version, device, updated_at FROM notes
          WHERE account_id = ?1 AND uid = ?2 AND version = ?3 AND ${writesLeft("?1", "?4")}
         RETURNING id`,
      )
      .bind(account, uid, current.version, limits.max_writes_day);
    // Saving also brings a deleted note back.
    const update = db
      .prepare(
        `UPDATE notes SET content = ?4, title = ?5, chars = ?6, version = version + 1, device = ?7,
                updated_at = datetime('now'), deleted_at = NULL
          WHERE account_id = ?1 AND uid = ?2 AND version = ?3 AND ${writesLeft("?1", "?8")}
         RETURNING version, updated_at`,
      )
      .bind(account, uid, current.version, sealed, title, chars, device, limits.max_writes_day);

    const results = await db.batch<{ id: number; version: number; updated_at: string }>(
      keep
        ? [
            backup,
            update,
            pruneByCount(db, account, uid, limits.max_backups),
            pruneBySize(db, account, limits.backup_storage_mb * MB),
            countWrite(db, account, limits.max_writes_day),
          ]
        : [update, countWrite(db, account, limits.max_writes_day)],
    );
    const row = results[keep ? 1 : 0]!.results[0];
    // Another save got there first, or the day's writes were used up meanwhile: read again to tell which.
    if (!row) continue;

    const backupId = keep ? (results[0]!.results[0]?.id ?? null) : null;
    const conflict = stale && backupId !== null;
    return { ok: true, version: row.version, updated_at: row.updated_at, conflict, backup_id: conflict ? backupId : null };
  }
  // A 503: the client keeps the text and tries again.
  throw new Error("the note kept changing while it was being saved");
}
