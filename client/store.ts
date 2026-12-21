// What the browser keeps: unsent text and Focus clocks, under the account's id, so that nothing of
// one account is ever sent with another's (spec 8). Both hold note text and go on signing out.
// Storage may be full or blocked: the pages then work without it.

import type { Clocks } from "./clock";
import type { Draft } from "./sync";

export interface StoredDraft extends Draft {
  kind: "note" | "focus" | "reminder";
  /** A colour picked before the note was first stored. */
  color: string | null;
}

const draftPrefix = (account: string) => `${account}:draft:`;
const clocksKey = (account: string) => `${account}:clocks`;

function read(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null");
  } catch {
    return null;
  }
}

function write(key: string, value: unknown): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // The page still has the text.
  }
}

function keys(prefix: string): string[] {
  try {
    return Object.keys(localStorage).filter((key) => key.startsWith(prefix));
  } catch {
    return [];
  }
}

function asDraft(value: unknown): StoredDraft | null {
  const draft = value as Partial<StoredDraft> | null;
  if (typeof draft?.text !== "string" || !Number.isInteger(draft.base)) return null;
  return {
    text: draft.text,
    base: draft.base!,
    kind: draft.kind === "focus" || draft.kind === "reminder" ? draft.kind : "note",
    color: typeof draft.color === "string" ? draft.color : null,
  };
}

export const readDraft = (account: string, uid: string): StoredDraft | null =>
  asDraft(read(draftPrefix(account) + uid));

export const writeDraft = (account: string, uid: string, draft: StoredDraft | null): void =>
  write(draftPrefix(account) + uid, draft);

/** Every draft of the account. */
export function drafts(account: string): { uid: string; draft: StoredDraft }[] {
  const prefix = draftPrefix(account);
  return keys(prefix).flatMap((key) => {
    const draft = asDraft(read(key));
    return draft ? [{ uid: key.slice(prefix.length), draft }] : [];
  });
}

export const readClocks = (account: string): Clocks => (read(clocksKey(account)) as Clocks | null) ?? {};

export const writeClocks = (account: string, clocks: Clocks): void => write(clocksKey(account), clocks);

/** Removes everything kept for an account. */
export function forgetAccount(account: string): void {
  for (const key of keys(`${account}:`)) write(key, null);
}
