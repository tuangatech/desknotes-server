// What the Reminders card of My desk says (spec 9.3): the next reminder, its time and how many are
// open. From the desktop app's src/reminder.ts and src/focus-card.ts, without the ringing. No DOM.

import { last, next, read, type Schedule, shortWhen } from "./schedule";
import { tasksOf } from "./tasks";

export interface ReminderCard {
  /** The reminder named, without its bracket; null when nothing is open. */
  title: string | null;
  /** When it falls; empty for a line with no time. */
  at: string;
  open: number;
  /** How many items there are, ticked ones too. */
  of: number;
}

/** A date that passed this long ago, and is still open, was missed. */
const MISSED_MS = 24 * 60 * 60 * 1000;

function reminderOf(text: string): { schedule: Schedule; label: string } | null {
  const found = read(text);
  if (!found || found === "unreadable") return null;
  return { schedule: found.schedule, label: found.words || "Reminder" };
}

/** The next time, or, for a date that has passed, that time. */
function timeOf(schedule: Schedule, now: number): string {
  const at = next(now, schedule) ?? last(now, schedule);
  if (at === null) return "";
  const passed = schedule.type === "date" ? last(now, schedule) : null;
  const text = shortWhen(at, now);
  return passed !== null && now - passed >= MISSED_MS ? `Missed ${text}` : text;
}

/** The open item whose time comes next; without one, the first with no time, else the first. */
export function reminderCard(text: string, now: number): ReminderCard {
  const items = tasksOf(text);
  const open = items.filter((item) => !item.done);
  const [soonest] = open
    .flatMap((item) => {
      const reminder = reminderOf(item.text);
      const time = reminder ? next(now, reminder.schedule) : null;
      return time === null ? [] : [{ item, time }];
    })
    .sort((a, b) => a.time - b.time);
  const current = soonest?.item ?? open.find((item) => !reminderOf(item.text)) ?? open[0];
  const reminder = current ? reminderOf(current.text) : null;
  return {
    title: reminder?.label ?? current?.text ?? null,
    at: reminder ? timeOf(reminder.schedule, now) : "",
    open: open.length,
    of: items.length,
  };
}

/** How long until the next whole minute, a moment after it so that the clock has turned. */
export const untilNextMinute = (now: number): number => 60_000 - (now % 60_000) + 250;
