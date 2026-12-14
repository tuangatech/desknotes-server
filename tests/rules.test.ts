// tests/rules.test.ts
// The rules as plain functions: what is kept (spec 7.1), titles, counting and settings.

import { describe, expect, it } from "vitest";
import { removedChars, worthKeeping, type Replacement } from "../src/notes/history";
import { countChars, isBlank, normalizeNewlines, titleOf } from "../src/notes/text";
import { resolveSettings } from "../src/settings";

const now = new Date("2026-12-14T12:00:00Z");
const minutesAgo = (minutes: number) => new Date(now.getTime() - minutes * 60_000);

/** A replacement that no rule catches unless the test changes something. */
const replacing = (oldText: string, newText: string, more: Partial<Replacement> = {}): Replacement => ({
  oldText,
  newText,
  stale: false,
  newest: { chars: countChars(oldText), replacedAt: minutesAgo(10) },
  now,
  ...more,
});

const long = "x".repeat(300);

describe("what is removed", () => {
  it.each([
    ["only added", "milk", "milk and eggs", 0],
    ["added in the middle", "ab", "aXb", 0],
    ["a stretch removed", "one two three", "one three", 4],
    ["a stretch replaced", "one two three", "one 2 three", 3],
    ["everything", "abc", "", 3],
    ["repeated letters", "aaaa", "aa", 2],
    ["one emoji", "hi 😀!", "hi !", 1],
    ["two emoji that share their first half", "😀", "😁", 1],
    ["two emoji that share their second half", "a\u{1F600}b", "a\u{2F600}b", 1],
  ])("%s", (_, oldText, newText, removed) => {
    expect(removedChars(oldText, newText)).toBe(removed);
  });
});

describe("what is kept", () => {
  it("never blank text, also in a clash", () => {
    expect(worthKeeping(replacing("", "new", { stale: true }))).toBe(false);
    expect(worthKeeping(replacing("  \n ", "new", { stale: true }))).toBe(false);
  });

  it("not text that only grew, with an up-to-date base", () => {
    expect(worthKeeping(replacing("milk", "milk\neggs", { newest: null }))).toBe(false);
  });

  it("not an unchanged text", () => {
    expect(worthKeeping(replacing("milk", "milk", { stale: true }))).toBe(false);
  });

  it("a clash, even when text was only added", () => {
    expect(worthKeeping(replacing("milk", "milk\neggs", { stale: true }))).toBe(true);
  });

  it("a removal of 100 characters or more", () => {
    expect(worthKeeping(replacing(long, long.slice(100)))).toBe(true);
    expect(worthKeeping(replacing(long, long.slice(99)))).toBe(false);
  });

  it("a removal of half the note or more", () => {
    expect(worthKeeping(replacing("abcdef", "abc"))).toBe(true);
    expect(worthKeeping(replacing("abcdef", "abcd"))).toBe(false);
  });

  it("the first change after a break, or with no backup yet", () => {
    const [oldText, newText] = ["abcdefgh", "abcdefg!"];
    expect(worthKeeping(replacing(oldText, newText))).toBe(false);
    expect(worthKeeping(replacing(oldText, newText, { newest: null }))).toBe(true);
    expect(worthKeeping(replacing(oldText, newText, { newest: { chars: 8, replacedAt: minutesAgo(61) } }))).toBe(true);
    expect(worthKeeping(replacing(oldText, newText, { newest: { chars: 8, replacedAt: minutesAgo(60) } }))).toBe(false);
  });

  it("small deletions that add up", () => {
    const shorter = long.slice(1);
    const newest = (chars: number) => ({ newest: { chars, replacedAt: minutesAgo(10) } });
    expect(worthKeeping(replacing(long, shorter, newest(200)))).toBe(true);
    expect(worthKeeping(replacing(long, shorter, newest(201)))).toBe(false);
    // Not when the text does not get shorter.
    expect(worthKeeping(replacing(long, `${long.slice(1)}y`, newest(10)))).toBe(false);
  });

  it("counts by code point", () => {
    const faces = "😀".repeat(150);
    expect(worthKeeping(replacing(faces, "😀".repeat(100)))).toBe(false);
    expect(worthKeeping(replacing(faces, "😀".repeat(50)))).toBe(true);
  });
});

describe("text", () => {
  it("counts code points", () => {
    expect(countChars("Việt 😀")).toBe(6);
  });

  it("uses LF line endings", () => {
    expect(normalizeNewlines("a\r\nb\rc\n")).toBe("a\nb\nc\n");
  });

  it("knows blank text", () => {
    expect(isBlank(" \n\t ")).toBe(true);
    expect(isBlank(" . ")).toBe(false);
  });

  it("takes the first non-blank line as the title", () => {
    expect(titleOf("\n \n  Shopping \t list  \nmilk")).toBe("Shopping list");
    expect(titleOf(" \n\n")).toBe("");
  });

  it("cuts a title to 60 characters", () => {
    expect(titleOf("a".repeat(60))).toBe("a".repeat(60));
    expect(titleOf("a".repeat(61))).toBe(`${"a".repeat(59)}…`);
    expect(titleOf("😀".repeat(100_000))).toBe(`${"😀".repeat(59)}…`);
  });
});

describe("settings", () => {
  it("are the defaults without rows", () => {
    expect(resolveSettings([])).toMatchObject({ max_notes: 7, max_note_chars: 20_000, latest_app: "" });
  });

  it("take a stored value that is allowed, and no other", () => {
    const settings = resolveSettings([
      { name: "max_notes", value: "3" },
      { name: "max_note_chars", value: "200000" },
      { name: "max_writes_day", value: "many" },
      { name: "latest_app", value: "1.2.3" },
      { name: "min_app", value: "<script>" },
      { name: "notice", value: "n".repeat(201) },
      { name: "daily_job_at", value: "2026-12-14 03:00:00" },
    ]);
    expect(settings).toMatchObject({
      max_notes: 3,
      max_note_chars: 20_000,
      max_writes_day: 1_000,
      latest_app: "1.2.3",
      min_app: "",
      notice: "",
    });
    expect(settings).not.toHaveProperty("daily_job_at");
  });
});
