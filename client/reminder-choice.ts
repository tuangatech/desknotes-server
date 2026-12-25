// A copy of the desktop app's src/reminder-choice.ts, for the + Reminder form (spec 9.6). Only types
// differ: change the app's file first, then copy it again. The form only writes text: anything it
// makes can also be typed. No DOM.

import { type Schedule, type Time, write, yearOf } from "./schedule";

export const REPEATS = ["daily", "weekday", "days", "monthly", "yearly"] as const;
export type Repeat = (typeof REPEATS)[number];

export type Choice = {
  what: string;
  often: "once" | "repeat";
  repeat: Repeat;
  /** 0 for Sunday, for chosen days. */
  days: number[];
  /** A day of the month, for monthly; as typed. */
  ofMonth: string;
  /** `2027-01-15`, or empty. Once with no date is a time only. */
  date: string;
  /** `15:00`, or empty. */
  time: string;
};

const WEEK = [1, 2, 3, 4, 5, 6, 0];
const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];
const WEEKDAYS = [1, 2, 3, 4, 5];

const two = (value: number): string => String(value).padStart(2, "0");

const dateText = (year: number, month: number, day: number): string =>
  `${year}-${two(month)}-${two(day)}`;

const timeText = ({ hour, minute }: Time): string => `${two(hour)}:${two(minute)}`;

/** The choice for a new reminder: once, today, at the next whole hour. */
export function newChoice(now: number): Choice {
  const soon = new Date(now);
  soon.setHours(soon.getHours() + 1, 0, 0, 0);
  return {
    what: "",
    often: "once",
    repeat: "daily",
    days: [],
    ofMonth: String(new Date(now).getDate()),
    date: dateText(soon.getFullYear(), soon.getMonth() + 1, soon.getDate()),
    time: timeText({ hour: soon.getHours(), minute: 0 }),
  };
}

const sameDays = (days: number[], other: number[]): boolean =>
  days.length === other.length && other.every((day) => days.includes(day));

/** The form filled in from a line that is there. */
export function choiceOf(schedule: Schedule, what: string, now: number): Choice {
  const blank = { ...newChoice(now), what, time: timeText(schedule.time) };
  const repeat = { ...blank, often: "repeat" as const };
  switch (schedule.type) {
    case "time":
      // With no date it stays a to-do that comes each day until ticked.
      return { ...blank, date: "" };
    case "date": {
      const year = schedule.year ?? yearOf(now, schedule);
      return { ...blank, date: dateText(year, schedule.month, schedule.day) };
    }
    case "weekly": {
      const which = sameDays(schedule.days, EVERY_DAY)
        ? "daily"
        : sameDays(schedule.days, WEEKDAYS)
          ? "weekday"
          : "days";
      return { ...repeat, repeat: which, days: [...schedule.days] };
    }
    case "monthly":
      return { ...repeat, repeat: "monthly", ofMonth: String(schedule.day) };
    case "yearly": {
      // A year that has the day, so that the date field can hold 29 February.
      const year = schedule.month === 2 && schedule.day === 29 ? 2028 : new Date(now).getFullYear();
      return { ...repeat, repeat: "yearly", date: dateText(year, schedule.month, schedule.day) };
    }
  }
}

/** The schedule chosen, or what is still missing. */
export function scheduleOf(choice: Choice): Schedule | { missing: string } {
  const at = /^(\d{2}):(\d{2})/.exec(choice.time);
  if (!at) return { missing: "Give a time" };
  const time = { hour: Number(at[1]), minute: Number(at[2]) };
  const date = /^(\d{4})-(\d{2})-(\d{2})$/.exec(choice.date);
  const [year, month, day] = (date ? date.slice(1).map(Number) : [0, 0, 0]) as [number, number, number];
  if (choice.often === "once") {
    return date ? { type: "date", year, month, day, time } : { type: "time", time };
  }
  switch (choice.repeat) {
    case "daily":
      return { type: "weekly", days: WEEK, time };
    case "weekday":
      return { type: "weekly", days: WEEKDAYS, time };
    case "days":
      return choice.days.length > 0
        ? { type: "weekly", days: WEEK.filter((one) => choice.days.includes(one)), time }
        : { missing: "Choose a day" };
    case "monthly": {
      const of = Number(choice.ofMonth);
      return Number.isInteger(of) && of >= 1 && of <= 31
        ? { type: "monthly", day: of, time }
        : { missing: "Give a day of the month, 1 to 31" };
    }
    case "yearly":
      return date ? { type: "yearly", month, day, time } : { missing: "Give a date" };
  }
}

/** The line the choice writes, or null while something is missing. */
export function lineOf(choice: Choice): string | null {
  const schedule = scheduleOf(choice);
  if ("missing" in schedule) return null;
  return `${write(schedule)} ${choice.what.trim()}`.trimEnd();
}
