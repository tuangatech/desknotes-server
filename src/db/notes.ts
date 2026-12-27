// src/db/notes.ts
// Reading, colouring and deleting notes. Saving is in save.ts. Every function takes the account
// first, and every statement names it.

import type { AccountId } from "../auth/account-id";
import { focusFrom, type FocusSettings } from "../notes/focus";
import type { Kind } from "../notes/kinds";
import type { NoteCipher } from "./crypto";
import { focusRow, type FocusRow } from "./focus";
import { presenceRows, type PresenceRow } from "./presence";
import { countWriteIfLive, writesLeft, writesToday } from "./writes";

export interface Store {
  db: D1Database;
  cipher: NoteCipher;
}

export { KINDS, type Kind } from "../notes/kinds";

export interface ListedNote {
  uid: string;
  title: string;
  version: number;
  updated_at: string;
  device: string | null;
  color: string | null;
  kind: Kind;
}

export interface ReadNote {
  version: number;
  updated_at: string;
  device: string | null;
  kind: Kind;
  color: string | null;
  deleted: boolean;
  /** Decrypts the text: not done for a reply that does not carry it. */
  content(): Promise<string>;
}

/** The notes that are not deleted, newest change first, the Focus settings, and who is in use. */
export async function listNotes(
  account: AccountId,
  { db, cipher }: Store,
): Promise<{ notes: ListedNote[]; focus: FocusSettings; presence: PresenceRow[] }> {
  const [notes, presence, focus] = await db.batch([
    db
      .prepare(
        `SELECT uid, title, version, updated_at, device, color, kind FROM notes
          WHERE account_id = ?1 AND deleted_at IS NULL
          ORDER BY updated_at DESC, created_at DESC, uid`,
      )
      .bind(account),
    presenceRows(db, account),
    focusRow(db, account),
  ]);
  const rows = notes!.results as ListedNote[];
  return {
    notes: await Promise.all(
      rows.map(async (row) => ({ ...row, title: await cipher.decrypt(account, row.uid, "title", row.title) })),
    ),
    focus: focusFrom((focus!.results[0] as FocusRow | undefined) ?? {}),
    presence: presence!.results as PresenceRow[],
  };
}

/** One note, deleted or not, or null. And who is in use. */
export async function readNote(
  account: AccountId,
  { db, cipher }: Store,
  uid: string,
): Promise<{ note: ReadNote | null; presence: PresenceRow[] }> {
  const [note, presence] = await db.batch([
    db
      .prepare(
        `SELECT content, version, updated_at, device, kind, color, deleted_at FROM notes
          WHERE account_id = ?1 AND uid = ?2`,
      )
      .bind(account, uid),
    presenceRows(db, account),
  ]);
  const row = note!.results[0] as
    | {
        content: string;
        version: number;
        updated_at: string;
        device: string | null;
        kind: Kind;
        color: string | null;
        deleted_at: string | null;
      }
    | undefined;
  return {
    note: row
      ? {
          version: row.version,
          updated_at: row.updated_at,
          device: row.device,
          kind: row.kind,
          color: row.color,
          deleted: row.deleted_at !== null,
          content: () => cipher.decrypt(account, uid, "text", row.content),
        }
      : null,
    presence: presence!.results as PresenceRow[],
  };
}

/** Gives a note a colour. Not an edit: nothing else of it changes (spec 6.5). */
export async function setColor(
  account: AccountId,
  { db }: Store,
  uid: string,
  color: string,
  maxWrites: number,
): Promise<"ok" | "daily-limit" | "missing" | "deleted"> {
  const [writes, note] = await db.batch<{ writes: number; deleted_at: string | null }>([
    writesToday(db, account),
    db.prepare("SELECT deleted_at FROM notes WHERE account_id = ?1 AND uid = ?2").bind(account, uid),
  ]);
  if ((writes!.results[0]?.writes ?? 0) >= maxWrites) return "daily-limit";
  const found = note!.results[0];
  if (!found) return "missing";
  if (found.deleted_at !== null) return "deleted";

  // The change first, while the count is what it was; the count last, with the same conditions.
  const [updated] = await db.batch([
    db
      .prepare(
        `UPDATE notes SET color = ?3 WHERE account_id = ?1 AND uid = ?2 AND deleted_at IS NULL AND ${writesLeft("?1", "?4")}`,
      )
      .bind(account, uid, color, maxWrites),
    countWriteIfLive(db, account, uid, maxWrites),
  ]);
  if (updated!.meta.changes > 0) return "ok";
  // Nothing changed: the note was deleted meanwhile, or another request used the last write.
  return (await writesToday(db, account).first<number>("writes"))! >= maxWrites ? "daily-limit" : "deleted";
}

/** Soft delete. Also "ok" for a note that is deleted already or was never there. */
export async function deleteNote(
  account: AccountId,
  { db }: Store,
  uid: string,
  maxWrites: number,
): Promise<"ok" | "daily-limit"> {
  const writes = await writesToday(db, account).first<number>("writes");
  if ((writes ?? 0) >= maxWrites) return "daily-limit";
  const [, deleted] = await db.batch([
    // Before the update, while the note still counts as live. changes() is 1 when it counted a write.
    countWriteIfLive(db, account, uid, maxWrites),
    // The update may not count the write it has just seen: `changes()` takes it away again.
    db
      .prepare(
        `UPDATE notes SET deleted_at = datetime('now')
          WHERE account_id = ?1 AND uid = ?2 AND deleted_at IS NULL
            AND (SELECT writes_today FROM accounts WHERE id = ?1) - changes() < ?3`,
      )
      .bind(account, uid, maxWrites),
  ]);
  // Nothing changed: the note was deleted already or never there, or another request used the last write.
  if (deleted!.meta.changes === 0 && ((await writesToday(db, account).first<number>("writes")) ?? 0) >= maxWrites) {
    return "daily-limit";
  }
  return "ok";
}

/** The text of every Focus and Reminder that is not deleted, by uid: the list page draws its cards from it. */
export async function itemTexts(account: AccountId, { db, cipher }: Store): Promise<Record<string, string>> {
  const { results } = await db
    .prepare("SELECT uid, content FROM notes WHERE account_id = ?1 AND kind IN ('focus', 'reminder') AND deleted_at IS NULL")
    .bind(account)
    .all<{ uid: string; content: string }>();
  return Object.fromEntries(
    await Promise.all(results.map(async (row) => [row.uid, await cipher.decrypt(account, row.uid, "text", row.content)])),
  );
}
