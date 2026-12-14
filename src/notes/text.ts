// src/notes/text.ts
// What the rules need to know about a note's text. Characters are code points (spec 7.1).

const TITLE_CHARS = 60;

/** The number of code points. */
export function countChars(text: string): number {
  let count = 0;
  for (let i = 0; i < text.length; i++) {
    // The second half of a surrogate pair is not counted.
    const unit = text.charCodeAt(i);
    if (unit < 0xdc00 || unit > 0xdfff) count++;
  }
  return count;
}

/** CRLF and CR become LF. */
export function normalizeNewlines(text: string): string {
  return text.replace(/\r\n?/g, "\n");
}

/** Nothing but white space. */
export function isBlank(text: string): boolean {
  return !/\S/.test(text);
}

/** The first non-blank line, white space collapsed, at most 60 characters (spec 6.2). */
export function titleOf(text: string): string {
  const start = text.search(/\S/);
  if (start === -1) return "";
  const end = text.indexOf("\n", start);
  const line = text
    .slice(start, end === -1 ? text.length : end)
    .replace(/\s+/g, " ")
    .trim();
  // Twice as many code units always hold enough code points.
  const chars = Array.from(line.slice(0, 2 * TITLE_CHARS + 2));
  return chars.length <= TITLE_CHARS ? line : `${chars.slice(0, TITLE_CHARS - 1).join("")}…`;
}
