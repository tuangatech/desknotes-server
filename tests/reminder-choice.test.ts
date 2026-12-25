// The app's tests of the same two files (spec 9.6), and where Add puts the line.
import { describe, expect, it } from "vitest";
import { type Choice, choiceOf, lineOf, newChoice, scheduleOf } from "../client/reminder-choice";
import { read } from "../client/schedule";
import { appended } from "../client/tasks";

// Local time. 19 December 2026 is a Saturday.
const now = new Date(2026, 11, 19, 12, 20).getTime();
const choice = (given: Partial<Choice>): Choice => ({ ...newChoice(now), what: "Standup", ...given });
const repeat = (given: Partial<Choice>) => choice({ often: "repeat", time: "15:00", ...given });

describe("the form of a reminder", () => {
  it("starts with once, today, at the next whole hour", () => {
    expect(newChoice(now)).toMatchObject({ often: "once", date: "2026-12-19", time: "13:00" });
    const late = new Date(2026, 11, 31, 23, 10).getTime();
    expect(newChoice(late)).toMatchObject({ date: "2027-01-01", time: "00:00" });
  });

  it("writes each sort", () => {
    expect(lineOf(choice({ date: "2027-01-15", time: "15:00" }))).toBe("[1/15/2027 3pm] Standup");
    expect(lineOf(choice({ date: "", time: "15:30" }))).toBe("[3:30pm] Standup");
    expect(lineOf(repeat({ repeat: "daily" }))).toBe("[daily 3pm] Standup");
    expect(lineOf(repeat({ repeat: "weekday" }))).toBe("[weekday 3pm] Standup");
    expect(lineOf(repeat({ repeat: "days", days: [4, 2] }))).toBe("[Tue Thu 3pm] Standup");
    expect(lineOf(repeat({ repeat: "monthly", ofMonth: "1" }))).toBe("[1st 3pm] Standup");
    expect(lineOf(repeat({ repeat: "yearly", date: "2026-01-15" }))).toBe(
      "[yearly 1/15 3pm] Standup",
    );
    expect(lineOf(choice({ what: "  ", date: "", time: "09:00" }))).toBe("[9am]");
  });

  it("says what is missing", () => {
    expect(scheduleOf(choice({ time: "" }))).toEqual({ missing: "Give a time" });
    expect(scheduleOf(repeat({ repeat: "days", days: [] }))).toEqual({ missing: "Choose a day" });
    expect(lineOf(repeat({ repeat: "monthly", ofMonth: "32" }))).toBeNull();
    expect(lineOf(repeat({ repeat: "monthly", ofMonth: "" }))).toBeNull();
    expect(lineOf(repeat({ repeat: "yearly", date: "" }))).toBeNull();
  });

  it.each([
    "[3pm] Call",
    "[1/15/2027 3pm] Call",
    "[daily 9am] Pills",
    "[weekday 3pm] Stretch",
    "[Tue Thu 3pm] Standup",
    "[1st 9am] Rent",
    "[yearly 1/15 9am] Birthday",
    "[yearly 2/29 9am] Birthday",
  ])("opens %s as it is, and writes the same line", (line) => {
    const found = read(line);
    if (!found || found === "unreadable") throw new Error("not read");
    expect(lineOf(choiceOf(found.schedule, found.words, now))).toBe(line);
  });
});

describe("adding the line", () => {
  it("puts it at the end, on a new line", () => {
    expect(appended("", "[3pm] Call")).toBe("[3pm] Call");
    expect(appended("One", "[3pm] Call")).toBe("One\n[3pm] Call");
    expect(appended("One\n", "[3pm] Call")).toBe("One\n[3pm] Call");
  });
});
