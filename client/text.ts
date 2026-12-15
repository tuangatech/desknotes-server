// Changes of a note's text. No DOM.

/** What to replace to make `old` into `now`: only what differs. */
export function changeBetween(old: string, now: string): { from: number; to: number; insert: string } {
  let from = 0;
  while (from < old.length && old[from] === now[from]) from++;
  let kept = 0;
  const most = Math.min(old.length, now.length) - from;
  while (kept < most && old[old.length - 1 - kept] === now[now.length - 1 - kept]) kept++;
  return { from, to: old.length - kept, insert: now.slice(from, now.length - kept) };
}

/** Where a cursor at `at` is after that change: in the same place of the text, as far as there is one. */
export function moved(at: number, { from, to, insert }: { from: number; to: number; insert: string }): number {
  if (at <= from) return at;
  return at >= to ? at + insert.length - (to - from) : from + insert.length;
}
