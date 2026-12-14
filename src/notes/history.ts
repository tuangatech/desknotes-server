// src/notes/history.ts
// When the text a save replaces is kept as a backup (spec 7.1).

import { countChars, isBlank } from "./text";

const BIG_REMOVAL_CHARS = 100;
const SHRINK_CHARS = 100;
const RECENT_MS = 60 * 60 * 1000;

export interface Replacement {
  oldText: string;
  newText: string;
  /** The save was based on another version than the stored one. */
  stale: boolean;
  /** The note's newest backup, when it has one. */
  newest: { chars: number; replacedAt: Date } | null;
  now: Date;
}

const isHigh = (unit: number) => unit >= 0xd800 && unit <= 0xdbff;
const isLow = (unit: number) => unit >= 0xdc00 && unit <= 0xdfff;

/** The characters of the old text between the start and the end it shares with the new one. */
export function removedChars(oldText: string, newText: string): number {
  const shorter = Math.min(oldText.length, newText.length);
  let start = 0;
  while (start < shorter && oldText.charCodeAt(start) === newText.charCodeAt(start)) start++;
  // Two different characters can share their first half.
  if (start > 0 && isHigh(oldText.charCodeAt(start - 1))) start--;
  let end = 0;
  while (
    end < shorter - start &&
    oldText.charCodeAt(oldText.length - 1 - end) === newText.charCodeAt(newText.length - 1 - end)
  ) {
    end++;
  }
  if (end > 0 && isLow(oldText.charCodeAt(oldText.length - end))) end--;
  return countChars(oldText.slice(start, oldText.length - end));
}

/** Whether the replaced text is to be kept. */
export function worthKeeping({ oldText, newText, stale, newest, now }: Replacement): boolean {
  if (oldText === newText || isBlank(oldText)) return false;
  // Two devices saving over each other.
  if (stale) return true;

  const removed = removedChars(oldText, newText);
  // Only text was added.
  if (removed === 0) return false;

  const oldChars = countChars(oldText);
  if (removed >= BIG_REMOVAL_CHARS || removed * 2 >= oldChars) return true;
  if (!newest || now.getTime() - newest.replacedAt.getTime() > RECENT_MS) return true;
  // Many small deletions that add up.
  return countChars(newText) < oldChars && oldChars - newest.chars >= SHRINK_CHARS;
}
