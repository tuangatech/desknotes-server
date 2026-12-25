// The browser code without a browser: keeping a note in step (spec 8), the clocks of a Focus
// (spec 9.5) and the copied list rules.

import "../public/focus.js";
import "../public/list.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { doneEdit, followed, focusCard, leftOf, reopenEdit, started, timeText, type Clocks } from "../client/clock";
import { kindFor, openTarget } from "../src/notes/fixed";
import { NoteSync, type Draft, type Reply, type Start } from "../client/sync";
import { reminderCard } from "../client/reminder";
import { MOST_MARKS, tasksOf } from "../client/tasks";
import { changeBetween, moved } from "../client/text";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const reply = (status: number, body: Record<string, unknown> | null = null, retryAfter: number | null = null): Reply => ({
  status,
  body,
  retryAfter,
});

/** A sync with scripted replies to its saves and reads. */
function setup(start: Partial<Start> = {}) {
  const saves: [string, number][] = [];
  const reads: number[] = [];
  const answers = { save: [] as Reply[], read: [] as Reply[] };
  const screen = { shown: null as string | null, draft: undefined as Draft | null | undefined, stored: 0 };
  let version = start.version ?? 1;
  const sync = new NoteSync(
    { version, content: "text", deleted: false, draft: null, maxChars: 100, ...start },
    {
      async save(content, base) {
        saves.push([content, base]);
        return answers.save.shift() ?? reply(200, { version: ++version, conflict: false });
      },
      async read(seen) {
        reads.push(seen);
        return answers.read.shift() ?? reply(304);
      },
    },
    {
      show: (shown) => (screen.shown = shown),
      composing: () => false,
      keep: (draft) => (screen.draft = draft),
      changed: () => {},
      stored: () => screen.stored++,
    },
  );
  return { sync, saves, reads, answers, screen };
}

const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);

describe("saving", () => {
  it("sends a second after typing stops, and forgets the draft", async () => {
    const { sync, saves, screen } = setup();
    sync.edited("text a");
    await wait(900);
    sync.edited("text ab");
    expect(screen.draft).toEqual({ text: "text ab", base: 1 });
    await wait(1_000);
    expect(saves).toEqual([["text ab", 1]]);
    expect(screen.draft).toBeNull();
    expect(screen.stored).toBe(1);
    expect(sync.status().text).toBe("Saved · just now");
  });

  it("sends after 10 seconds of typing without a pause", async () => {
    const { sync, saves } = setup();
    for (let i = 0; i < 24; i++) {
      sync.edited(`text ${i}`);
      await wait(500);
    }
    expect(saves.length).toBeGreaterThanOrEqual(1);
  });

  it("does not send a new note that is blank", async () => {
    const { sync, saves } = setup({ version: 0, content: "" });
    sync.edited("  \n");
    await wait(5_000);
    expect(saves).toEqual([]);
  });

  it("sends the draft of an earlier visit, on the version it was based on", async () => {
    const { sync, saves } = setup({ version: 5, draft: { text: "unsent", base: 3 } });
    expect(sync.value).toBe("unsent");
    await sync.push();
    expect(saves).toEqual([["unsent", 3]]);
  });

  it("says when another device's text was replaced", async () => {
    const { sync, answers } = setup();
    answers.save.push(reply(200, { version: 9, conflict: true }));
    sync.edited("mine");
    await wait(1_000);
    expect(sync.conflict).toBe(true);
  });

  it("keeps text and tries again after 5 seconds when the server is away", async () => {
    const { sync, saves, answers, screen } = setup();
    answers.save.push(reply(0), reply(503));
    sync.edited("mine");
    await wait(1_000);
    expect(sync.status().text).toBe("Not saved, retrying…");
    expect(screen.draft).toEqual({ text: "mine", base: 1 });
    await wait(5_100);
    await wait(10_100);
    expect(saves).toHaveLength(3);
    expect(sync.dirty).toBe(false);
  });

  it("stops saving, not reading, at the day's limit", async () => {
    const { sync, saves, reads, answers } = setup();
    answers.save.push(reply(429, { error: "daily limit reached" }, 3600));
    sync.edited("mine");
    await wait(1_000);
    expect(sync.status().text).toContain("Daily limit");
    sync.edited("mine!");
    await wait(2_000);
    await sync.poll();
    expect(saves).toHaveLength(1);
    expect(reads).toHaveLength(1);
  });

  it.each([
    [409, "note limit reached", "Not saved: note limit reached"],
    [413, "account storage full", "Not saved: account storage full"],
    [422, "invalid content", "Can’t save"],
  ])("does not send the same text again after a %i", async (status, error, shown) => {
    const { sync, saves, answers } = setup();
    answers.save.push(reply(status, { error }));
    sync.edited("mine");
    await wait(1_000);
    await sync.push();
    expect(saves).toHaveLength(1);
    expect(sync.status().text).toBe(shown);
  });

  it("does not send text over the limit, unless it is shorter than what is stored", async () => {
    const long = "x".repeat(200);
    const { sync, saves } = setup({ content: long });
    sync.edited(`${long}y`);
    await wait(1_000);
    expect(sync.status().text).toBe("Too long to save");
    sync.edited("x".repeat(150));
    await wait(1_000);
    expect(saves).toHaveLength(1);
  });

  it("is signed out after a 401", async () => {
    const { sync, answers } = setup();
    answers.save.push(reply(401));
    sync.edited("mine");
    await wait(1_000);
    expect(sync.status().text).toBe("Signed out");
  });
});

describe("reading", () => {
  const newer = reply(200, { content: "theirs", version: 2 });

  it("shows newer text from the server", async () => {
    const { sync, answers, screen } = setup();
    answers.read.push(newer);
    await sync.poll();
    expect(screen.shown).toBe("theirs");
    expect(sync.status().text).toBe("Updated");
    await sync.poll();
    expect(sync.version).toBe(2);
  });

  it("never replaces unsent typing", async () => {
    const { sync, answers, screen } = setup();
    sync.edited("mine");
    answers.read.push(newer);
    await sync.poll();
    expect(screen.shown).toBeNull();
    expect(sync.value).toBe("mine");
  });

  it("drops a reply that a save has overtaken", async () => {
    const { sync, answers, screen } = setup();
    answers.read.push(newer);
    const polled = sync.poll();
    sync.edited("mine");
    const pushed = sync.push();
    await Promise.all([polled, pushed]);
    expect(screen.shown).toBeNull();
  });

  it("locks a note deleted elsewhere, and unsent text brings it back", async () => {
    const gone = setup();
    gone.answers.read.push(reply(410, { error: "note deleted" }));
    await gone.sync.poll();
    expect(gone.sync.deleted).toBe(true);

    const typed = setup();
    typed.sync.edited("mine");
    typed.answers.read.push(reply(410, { error: "note deleted" }));
    await typed.sync.poll();
    await wait(0);
    expect(typed.saves).toEqual([["mine", 1]]);
    expect(typed.sync.deleted).toBe(false);
  });
});

describe("a Focus", () => {
  const text = "* [ ] Write\n* [x] Send\n* [ ] Call";

  it("has the tasks of its lines", () => {
    expect(tasksOf(text)).toEqual([
      { line: 0, text: "Write", done: false },
      { line: 1, text: "Send", done: true },
      { line: 2, text: "Call", done: false },
    ]);
  });

  it("runs one clock over all its notes", () => {
    const [write, , call] = tasksOf(text);
    let clocks: Clocks = started({}, "a", write!, 60_000, 0);
    clocks = started(clocks, "b", call!, 60_000, 10_000);
    expect(clocks["a"]![0]).toMatchObject({ phase: "paused", left: 50_000, endsAt: null });
    expect(leftOf(clocks["b"]![0]!, 25_000)).toBe(45_000);
    clocks = started(clocks, "b", write!, 60_000, 30_000);
    expect(clocks["b"]!.map((clock) => clock.phase)).toEqual(["stopped", "running"]);
  });

  it("keeps a clock with its task when a line is added above", () => {
    const [write] = tasksOf(text);
    const clocks = started({}, "a", write!, 60_000, 0)["a"]!;
    const moved = followed(clocks, tasksOf(`* [ ] New\n${text}`), 3);
    expect(moved.clocks[0]).toMatchObject({ text: "Write", line: 1 });
    expect(followed(clocks, tasksOf("* [ ] Call"), 3).clocks).toEqual([]);
  });

  it("ticks and reopens a task", () => {
    const apply = (source: string, edit: ListEdit) => source.slice(0, edit.from) + edit.insert + source.slice(edit.to);
    const [write, send] = tasksOf(text);
    expect(apply(text, doneEdit(text, write!))).toBe("* [x] Write\n* [x] Send\n* [ ] Call");
    expect(apply(text, reopenEdit(text, send!))).toBe("* [ ] Write\n* Send\n* [ ] Call");
    expect(apply("- Plain", doneEdit("- Plain", tasksOf("- Plain")[0]!))).toBe("- [x] Plain");
  });

  it("says on its card where it has got", () => {
    expect(focusCard(text, [])).toEqual({ title: "Write", done: 1, of: 3 });
    expect(focusCard("* [x] One", [])).toMatchObject({ title: "All done" });
    expect(timeText(61_500)).toBe("1:02");
  });

  // Thursday 24 December 2026, noon, by this computer's clock.
  const now = new Date(2026, 11, 24, 12, 0).getTime();
  const at = (text: string) => reminderCard(text, now);

  it("names on the Reminders card the one that comes next, with its time and how many are open", () => {
    expect(at("[3pm] Call Sam\n[1pm] Standup\n* [x] [12:30pm] Done")).toEqual({ title: "Standup", at: "13:00", open: 2, of: 3 });
    expect(at("[10:00] Standup")).toMatchObject({ title: "Standup", at: "Fri 10:00" });
    expect(at("[Tue 3pm] Weekly\n[12/28 9am] Once")).toMatchObject({ title: "Once", at: "Mon 09:00" });
    expect(at("[3pm]")).toMatchObject({ title: "Reminder", at: "15:00" });
  });

  it("puts a plain item before a date that has passed, and says one a day old was missed", () => {
    expect(at("[12/1/2026 9am] Gone\nBuy milk")).toEqual({ title: "Buy milk", at: "", open: 2, of: 2 });
    expect(at("[12/1/2026 9am] Gone")).toMatchObject({ title: "Gone", at: "Missed Dec 1" });
    expect(at("[12/24/2026 9am] This morning")).toMatchObject({ title: "This morning", at: "09:00" });
  });

  it("names nothing when none is open", () => {
    expect(at("* [x] One\n* [x] [3pm] Two")).toEqual({ title: null, at: "", open: 0, of: 2 });
    expect(at("\n  \n")).toEqual({ title: null, at: "", open: 0, of: 0 });
  });

  it("opens the fixed Focus and Reminders, or the older one", () => {
    const notes = [
      { uid: "b", kind: "reminder" as const },
      { uid: "a", kind: "focus" as const },
      { uid: "z", kind: "focus" as const },
    ];
    expect(openTarget("focus", notes)).toBe("/notes/a");
    expect(openTarget("reminder", notes)).toBe("/notes/b");
    expect(openTarget("focus", [{ uid: "focus", kind: "focus" }, ...notes])).toBe("/notes/focus?kind=focus");
    expect(openTarget("reminder", [])).toBe("/notes/reminders?kind=reminder");
    expect(kindFor("focus", "note")).toBe("focus");
    expect(kindFor("reminders", "focus")).toBe("reminder");
    expect(kindFor("main", "focus")).toBe("note");
    expect(kindFor("other", "reminder")).toBe("reminder");
  });

  it("limits the length of a task, and not how many there are", () => {
    const limits = { chars: 5 };
    expect(FocusRules.limit("abcde", "abcdef", 6, limits).text).toBe("abcde");
    // Any number of tasks, from three to many.
    const many = Array.from({ length: 40 }, (_, at) => `* [ ] t${at}`).join("\n");
    expect(FocusRules.allowed("", many, { chars: 30 })).toBe(true);
    expect(FocusRules.allowed("one\ntwo", "one\ntwo\nsix\nten", limits)).toBe(true);
    // Without limits given, 40 characters.
    expect(FocusRules.MAX_CHARS).toBe(40);
    expect(FocusRules.allowed("", "x".repeat(40))).toBe(true);
    expect(FocusRules.allowed("", "x".repeat(41))).toBe(false);
  });

  it("shows no dashes for a Focus of many tasks", () => {
    const many = Array.from({ length: MOST_MARKS + 1 }, (_, at) => `* [ ] t${at}`).join("\n");
    expect(focusCard(many, [])).toMatchObject({ title: "t0", done: 0, of: MOST_MARKS + 1 });
  });
});

describe("text", () => {
  it("changes only what differs, and keeps the cursor in its place", () => {
    const change = changeBetween("one two", "one and two");
    expect(change).toEqual({ from: 4, to: 4, insert: "and " });
    expect(moved(2, change)).toBe(2);
    expect(moved(6, change)).toBe(10);
  });

  it("continues a list on Enter", () => {
    expect(NoteList.enterAction("* [ ] one", 9)).toEqual({ from: 9, to: 9, insert: "\n* [ ] " });
  });
});
