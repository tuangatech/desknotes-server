// src/notes/pruning.ts
// Which backups are removed to meet the count and size limits (spec 7.4). The server does this
// inside the batch that adds a backup, so it runs as SQL (design 6.2, src/db/pruning.ts). These
// functions state the same rules where they can be read and tested; a test holds the two together.

const PROTECTED_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface BackupInfo {
  id: number;
  noteUid: string;
  /** Stored bytes. */
  size: number;
  /** UTC, as YYYY-MM-DD HH:MM:SS. */
  replacedAt: string;
}

interface Marked extends BackupInfo {
  newest: boolean;
  protected: boolean;
}

/** Marks each note's newest backup, and the first one of each of its last 7 days. */
function mark(backups: readonly BackupInfo[], now: Date): Marked[] {
  const since = new Date(now.getTime() - (PROTECTED_DAYS - 1) * DAY_MS).toISOString().slice(0, 10);
  const newest = new Map<string, number>();
  const firstOfDay = new Map<string, number>();
  for (const { id, noteUid, replacedAt } of backups) {
    const day = `${noteUid} ${replacedAt.slice(0, 10)}`;
    newest.set(noteUid, Math.max(id, newest.get(noteUid) ?? id));
    firstOfDay.set(day, Math.min(id, firstOfDay.get(day) ?? id));
  }
  return backups.map((backup) => ({
    ...backup,
    newest: newest.get(backup.noteUid) === backup.id,
    protected:
      backup.replacedAt >= since &&
      firstOfDay.get(`${backup.noteUid} ${backup.replacedAt.slice(0, 10)}`) === backup.id,
  }));
}

/** The ones to keep longest come first: the newest, then the protected, then by age. */
function byWorth(a: Marked, b: Marked): number {
  return Number(b.newest) - Number(a.newest) || Number(b.protected) - Number(a.protected) || b.id - a.id;
}

/** The backups of one note to remove, so that at most `max` stay. */
export function overCount(backups: readonly BackupInfo[], max: number, now: Date): number[] {
  return mark(backups, now)
    .sort(byWorth)
    .slice(max)
    .map((backup) => backup.id);
}

/** The backups of one account to remove, so that `maxBytes` hold the rest. No note's newest goes. */
export function overSize(backups: readonly BackupInfo[], maxBytes: number, now: Date): number[] {
  let running = 0;
  const remove: number[] = [];
  for (const backup of mark(backups, now).sort(byWorth)) {
    running += backup.size;
    if (running > maxBytes && !backup.newest) remove.push(backup.id);
  }
  return remove;
}
