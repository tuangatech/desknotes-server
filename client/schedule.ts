// A copy of the desktop app's src/schedule.ts, for the Reminders card on My desk (spec 9.3). Only
// types differ (the `!`s and `as`es this repository's stricter check needs): change the app's file
// first, then copy it again.
//
// The schedule of a reminder is written in brackets at the start of its line. A time or a date is a
// to-do. A day of the week, `weekday`, `daily`, a day of the month or `yearly` repeats. No DOM.

export type Time = { hour: number; minute: number };

export type Schedule =
  /** At the next such time, and again each day until ticked. */
  | { type: "time"; time: Time }
  /** Once. `year` is null until the app has written it into the line. */
  | { type: "date"; month: number; day: number; year: number | null; time: Time }
  /** Days of the week, 0 for Sunday; all seven for every day. */
  | { type: "weekly"; days: number[]; time: Time }
  /** A day of the month; a shorter month has it on its last day. */
  | { type: "monthly"; day: number; time: Time }
  | { type: "yearly"; month: number; day: number; time: Time };

export type Read =
  | { schedule: Schedule; words: string }
  /** Brackets that look like a schedule and are not understood. */
  | "unreadable"
  /** No schedule: the brackets, if any, are part of the words. */
  | null;

/** The time of a schedule that names a day and no time. */
export const MORNING: Time = { hour: 9, minute: 0 };

/** A time that passed up to this long ago counts as now. */
export const JUST_NOW_MS = 10 * 60 * 1000;

const DAY_NAMES = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTH_NAMES = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];
const SHORT_DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const SHORT_MONTHS = MONTH_NAMES.map((name) => name[0]!.toUpperCase() + name.slice(1, 3));
const WEEKDAYS = [1, 2, 3, 4, 5];
const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];
/** The order days are written in: the week starts on Monday. */
const WEEK = [1, 2, 3, 4, 5, 6, 0];

const BRACKETS = /^\[([^[\]]*)\]\s*(.*)$/;

/** A full name, or its first three letters or more: `tue`, `tues`, `thursday`, `fridays`. */
function nameAt(word: string, names: string[]): number {
  if (word.length < 3) return -1;
  return names.findIndex((name) => name.startsWith(word) || `${name}s` === word);
}

function timeOf(word: string): Time | null | "bad" {
  const found = /^(\d{1,2})(?::(\d{2}))?([ap]m)?$/.exec(word);
  // An hour alone needs am or pm.
  if (!found || (found[2] === undefined && found[3] === undefined)) return null;
  let hour = Number(found[1]);
  const minute = Number(found[2] ?? 0);
  if (found[3]) {
    // A 12-hour time: 12 am is midnight and 12 pm is noon.
    if (hour < 1 || hour > 12) return "bad";
    hour = (hour % 12) + (found[3] === "pm" ? 12 : 0);
  }
  return hour > 23 || minute > 59 ? "bad" : { hour, minute };
}

/** The days of a month; 29 for February when no year is given. */
const daysIn = (month: number, year: number | null): number =>
  new Date(year ?? 2028, month, 0).getDate();

type DayPart =
  | { type: "date"; month: number; day: number; year: number | null }
  | { type: "weekly"; days: number[] }
  | { type: "monthly"; day: number }
  | { type: "yearly"; month: number; day: number };

/** What is between the brackets, or null when it is not understood. */
function parse(inner: string): Schedule | null {
  const words = inner
    .toLowerCase()
    .replace(/,/g, " ")
    // "a.m." and "3 pm" become "am" and "3pm"; "21 . 25" becomes "21:25".
    .replace(/\b([ap])\.\s?m\./g, "$1m")
    .replace(/(\d)\s*([ap])\.?m\.?(?![a-z])/g, "$1$2m")
    .replace(/(\d)\s*[:.]\s*(\d{2})/g, "$1:$2")
    .replace(/([a-z])\./g, "$1 ")
    .split(/\s+/)
    .filter((word) => word !== "" && !["and", "at", "every"].includes(word));

  let time: Time | null = null;
  let date: { month: number; day: number; year: number | null } | null = null;
  let monthly: number | null = null;
  let yearly = false;
  const days = new Set<number>();

  for (let i = 0; i < words.length; i++) {
    const word = words[i]!;
    const read = timeOf(word);
    if (read === "bad") return null;
    if (read) {
      if (time) return null;
      time = read;
      continue;
    }
    if (word === "yearly") {
      yearly = true;
      continue;
    }
    if (word === "daily" || word === "day") {
      for (const day of EVERY_DAY) days.add(day);
      continue;
    }
    if (word === "weekday" || word === "weekdays") {
      for (const day of WEEKDAYS) days.add(day);
      continue;
    }
    const weekday = word === "weds" ? 3 : nameAt(word, DAY_NAMES);
    if (weekday >= 0) {
      days.add(weekday);
      continue;
    }
    const ordinal = /^(\d{1,2})(?:st|nd|rd|th)$/.exec(word);
    if (ordinal) {
      const day = Number(ordinal[1]);
      if (monthly !== null || day < 1 || day > 31) return null;
      monthly = day;
      continue;
    }
    const numbers = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?$/.exec(word);
    if (numbers) {
      if (date) return null;
      date = {
        month: Number(numbers[1]),
        day: Number(numbers[2]),
        year: numbers[3] ? Number(numbers[3]) : null,
      };
      continue;
    }
    const month = nameAt(word, MONTH_NAMES);
    const day = /^(\d{1,2})(?:st|nd|rd|th)?$/.exec(words[i + 1] ?? "");
    if (month >= 0 && day) {
      if (date) return null;
      const year = /^\d{4}$/.exec(words[i + 2] ?? "");
      date = { month: month + 1, day: Number(day[1]), year: year ? Number(year[0]) : null };
      i += year ? 2 : 1;
      continue;
    }
    return null;
  }

  if (date && (date.month < 1 || date.month > 12)) return null;
  if (date && (date.day < 1 || date.day > daysIn(date.month, date.year))) return null;

  const parts: DayPart[] = [];
  if (days.size > 0) parts.push({ type: "weekly", days: WEEK.filter((day) => days.has(day)) });
  if (monthly !== null) parts.push({ type: "monthly", day: monthly });
  if (yearly) {
    if (!date || date.year !== null) return null;
    parts.push({ type: "yearly", month: date.month, day: date.day });
  } else if (date) {
    parts.push({ type: "date", ...date });
  }
  if (parts.length > 1) return null;
  if (parts.length === 0) return time ? { type: "time", time } : null;
  return { ...parts[0]!, time: time ?? MORNING };
}

/** The schedule a line's text starts with, and the words after it. */
export function read(text: string): Read {
  const found = BRACKETS.exec(text);
  if (!found) return null;
  const inner = found[1]!;
  const schedule = parse(inner);
  if (schedule) return { schedule, words: found[2]!.trim() };
  const looks =
    /\d/.test(inner) ||
    inner
      .toLowerCase()
      .split(/[^a-z]+/)
      .some((word) => ["daily", "weekday", "weekdays"].includes(word) || nameAt(word, DAY_NAMES) >= 0);
  return looks ? "unreadable" : null;
}

/** It comes round again by itself, so it is never ticked. */
export const repeats = (schedule: Schedule): boolean =>
  schedule.type === "weekly" || schedule.type === "monthly" || schedule.type === "yearly";

/** `3pm`, `3:30pm`, as the form writes a time. */
function writtenTime({ hour, minute }: Time): string {
  const minutes = minute ? `:${String(minute).padStart(2, "0")}` : "";
  return `${hour % 12 || 12}${minutes}${hour < 12 ? "am" : "pm"}`;
}

const ordinal = (day: number): string => {
  const last = day % 10;
  const teen = day % 100 >= 11 && day % 100 <= 13;
  return `${day}${teen ? "th" : (["th", "st", "nd", "rd"][last] ?? "th")}`;
};

const sameDays = (days: number[], other: number[]): boolean =>
  days.length === other.length && other.every((day) => days.includes(day));

/** The bracket of a schedule, in one spelling: `[Tue Thu 3pm]`. */
export function write(schedule: Schedule): string {
  const time = writtenTime(schedule.time);
  switch (schedule.type) {
    case "time":
      return `[${time}]`;
    case "date": {
      const year = schedule.year === null ? "" : `/${schedule.year}`;
      return `[${schedule.month}/${schedule.day}${year} ${time}]`;
    }
    case "weekly": {
      const days = sameDays(schedule.days, EVERY_DAY)
        ? "daily"
        : sameDays(schedule.days, WEEKDAYS)
          ? "weekday"
          : schedule.days.map((day) => SHORT_DAYS[day]).join(" ");
      return `[${days} ${time}]`;
    }
    case "monthly":
      return `[${ordinal(schedule.day)} ${time}]`;
    case "yearly":
      return `[yearly ${schedule.month}/${schedule.day} ${time}]`;
  }
}

/** The moment of a day, by this computer's clock. A day past a month's end rolls over. */
const moment = (year: number, month: number, day: number, time: Time): number =>
  new Date(year, month - 1, day, time.hour, time.minute).getTime();

/** A day of a month, or its last day when the month is shorter. */
const within = (year: number, month: number, day: number): number =>
  Math.min(day, new Date(year, month, 0).getDate());

/** The year a date written without one means: that of the next time it falls. */
export function yearOf(
  now: number,
  { month, day, time }: { month: number; day: number; time: Time },
): number {
  const first = new Date(now).getFullYear();
  // Eight years reach the next 29 February from anywhere.
  for (let year = first; year < first + 9; year++) {
    if (day <= new Date(year, month, 0).getDate() && moment(year, month, day, time) >= now - JUST_NOW_MS)
      return year;
  }
  return first;
}

/** The times a schedule falls on around `now`, in order. */
function around(now: number, schedule: Schedule): number[] {
  const today = new Date(now);
  const year = today.getFullYear();
  const month = today.getMonth() + 1;
  const date = today.getDate();
  const { time } = schedule;
  switch (schedule.type) {
    case "time":
      return [-1, 0, 1].map((on) => moment(year, month, date + on, time));
    case "date":
      return [moment(schedule.year ?? yearOf(now, schedule), schedule.month, schedule.day, time)];
    case "weekly":
      return Array.from({ length: 15 }, (_, at) => moment(year, month, date + at - 7, time)).filter(
        (at) => schedule.days.includes(new Date(at).getDay()),
      );
    case "monthly":
      return [-1, 0, 1].map((on) => {
        const first = new Date(year, month - 1 + on, 1);
        const y = first.getFullYear();
        const m = first.getMonth() + 1;
        return moment(y, m, within(y, m, schedule.day), time);
      });
    case "yearly":
      return [-1, 0, 1].map((on) =>
        moment(year + on, schedule.month, within(year + on, schedule.month, schedule.day), time),
      );
  }
}

/** The latest time up to `now`, or null for a date still to come. */
export const last = (now: number, schedule: Schedule): number | null =>
  around(now, schedule)
    .filter((at) => at <= now)
    .at(-1) ?? null;

/** The first time after `now`, or null for a date that has passed. */
export const next = (now: number, schedule: Schedule): number | null =>
  around(now, schedule).find((at) => at > now) ?? null;

/** `09:05`, the way a chip shows a time. */
export const clockText = ({ hour, minute }: Time): string =>
  `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;

/**
 * A time as My desk shows it, short whatever the schedule is: the time on the day itself, the
 * day of the week and the time in the six days that follow, else the date.
 */
export function shortWhen(at: number, now: number): string {
  const [then, today] = [new Date(at), new Date(now)];
  const midnight = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());
  // Rounded: a day the clocks change on is not 24 hours long.
  const days = Math.round((midnight(then).getTime() - midnight(today).getTime()) / 86_400_000);
  const time = clockText({ hour: then.getHours(), minute: then.getMinutes() });
  if (days === 0) return time;
  if (days > 0 && days < 7) return `${SHORT_DAYS[then.getDay()]} ${time}`;
  const year = then.getFullYear() === today.getFullYear() ? "" : ` ${then.getFullYear()}`;
  return `${SHORT_MONTHS[then.getMonth()]} ${then.getDate()}${year}`;
}

/** What the chip says: how the schedule was read. */
export function describe(schedule: Schedule, now: number): string {
  const time = clockText(schedule.time);
  const named = (month: number, day: number) => `${SHORT_MONTHS[month - 1]} ${day}`;
  switch (schedule.type) {
    case "time":
      return time;
    case "date": {
      const other = schedule.year !== null && schedule.year !== new Date(now).getFullYear();
      return `${named(schedule.month, schedule.day)}${other ? ` ${schedule.year}` : ""} ${time}`;
    }
    case "weekly": {
      const days = sameDays(schedule.days, EVERY_DAY)
        ? "day"
        : sameDays(schedule.days, WEEKDAYS)
          ? "weekday"
          : schedule.days.map((day) => SHORT_DAYS[day]).join(", ");
      return `every ${days} ${time}`;
    }
    case "monthly":
      return `monthly on the ${ordinal(schedule.day)} ${time}`;
    case "yearly":
      return `yearly ${named(schedule.month, schedule.day)} ${time}`;
  }
}

/**
 * A line's text with the year written after a date that has none, or null when there is
 * nothing to add. Only the year is added: the rest stays as it was typed.
 */
export function withYear(text: string, now: number): string | null {
  const found = read(text);
  if (!found || found === "unreadable") return null;
  const { schedule } = found;
  if (schedule.type !== "date" || schedule.year !== null) return null;
  const year = yearOf(now, schedule);
  const bracket = text.slice(0, text.indexOf("]") + 1);
  const numbers = /\d{1,2}\/\d{1,2}(?![\d/])/;
  // A month's name, so that the 3 of "every 3 p.m." is not taken for a day.
  const written =
    /\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s*\d{1,2}(?:st|nd|rd|th)?(?![\d:a-z])/i;
  const added = numbers.test(bracket)
    ? bracket.replace(numbers, `$&/${year}`)
    : bracket.replace(written, `$& ${year}`);
  // Only a line that then says that year: anything else is left as it was typed.
  const result = read(added);
  const said = result && result !== "unreadable" ? result.schedule : null;
  return said?.type === "date" && said.year === year ? added + text.slice(bracket.length) : null;
}
