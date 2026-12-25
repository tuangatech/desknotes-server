// src/notes/fixed.ts
// The two notes an account has one of each (spec 4.2): a Focus and a Reminders. The apps open them
// by these ids, so that every computer and the phone open the same note. Older Focus and Reminder
// notes under other ids stay as they are.

import type { Kind } from "./kinds";

export const FOCUS_UID = "focus";
export const REMINDERS_UID = "reminders";

export const isFixed = (uid: string): boolean => uid === FOCUS_UID || uid === REMINDERS_UID;

/** The kind a note of this id has: the fixed ones and `main` have their own, any other what was asked. */
export function kindFor(uid: string, asked: Kind): Kind {
  if (uid === "main") return "note";
  if (uid === FOCUS_UID) return "focus";
  if (uid === REMINDERS_UID) return "reminder";
  return asked;
}

/**
 * Where the Focus or Reminders card of My desk goes: the fixed note. If there is none, but a note of
 * that kind from before exists, the one changed last; `notes` is newest first. Otherwise the fixed
 * note, which is made by the first text typed.
 */
export function openTarget(kind: "focus" | "reminder", notes: readonly { uid: string; kind: Kind }[]): string {
  const fixed = kind === "focus" ? FOCUS_UID : REMINDERS_UID;
  if (!notes.some((note) => note.uid === fixed)) {
    const older = notes.find((note) => note.kind === kind);
    if (older) return `/notes/${older.uid}`;
  }
  return `/notes/${fixed}?kind=${kind}`;
}
