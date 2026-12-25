// The + Reminder form of a Reminder page (spec 9.6). What it writes is decided in reminder-choice.ts.

import { el } from "./dom";
import { type Choice, lineOf, newChoice, type Repeat, scheduleOf } from "./reminder-choice";

/** `add` puts a line at the end of the text. */
export function reminderForm(add: (line: string) => void): void {
  const dialog = el<HTMLDialogElement>("#reminder");
  const form = el<HTMLFormElement>("#reminder form");
  const what = el<HTMLInputElement>("#reminder-what");
  const repeat = el<HTMLSelectElement>("#reminder-repeat");
  const days = [...form.querySelectorAll<HTMLButtonElement>("[data-day]")];
  const ofMonth = el<HTMLInputElement>("#reminder-of-month");
  const date = el<HTMLInputElement>("#reminder-date");
  const time = el<HTMLInputElement>("#reminder-time");

  const chosen = (): Choice => ({
    what: what.value,
    often: el<HTMLInputElement>('#reminder [name="often"]:checked').value === "repeat" ? "repeat" : "once",
    repeat: repeat.value as Repeat,
    days: days.filter((day) => day.getAttribute("aria-pressed") === "true").map((day) => Number(day.dataset["day"])),
    ofMonth: ofMonth.value,
    date: date.value,
    time: time.value,
  });

  /** Shows the fields that count for the choice, and the line it writes. */
  function draw(): void {
    const choice = chosen();
    const repeating = choice.often === "repeat";
    const shown: Record<string, boolean> = {
      repeat: repeating,
      days: repeating && choice.repeat === "days",
      month: repeating && choice.repeat === "monthly",
      date: !repeating || choice.repeat === "yearly",
    };
    for (const field of form.querySelectorAll<HTMLElement>("[data-show]")) {
      field.hidden = !shown[field.dataset["show"]!];
    }
    el("#reminder-writes").textContent = lineOf(choice) ?? "";
    el("#reminder-problem").textContent = "";
  }

  el("#write-reminder").addEventListener("click", () => {
    const choice = newChoice(Date.now());
    form.reset();
    for (const day of days) day.setAttribute("aria-pressed", "false");
    ofMonth.value = choice.ofMonth;
    date.value = choice.date;
    time.value = choice.time;
    draw();
    dialog.showModal();
    what.focus();
  });
  form.addEventListener("input", draw);
  form.addEventListener("change", draw);
  for (const day of days) {
    day.addEventListener("click", () => {
      day.setAttribute("aria-pressed", String(day.getAttribute("aria-pressed") !== "true"));
      draw();
    });
  }
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const choice = chosen();
    const line = lineOf(choice);
    if (line === null) {
      const schedule = scheduleOf(choice);
      el("#reminder-problem").textContent = "missing" in schedule ? schedule.missing : "";
      return;
    }
    dialog.close();
    add(line);
  });
  el("#reminder-cancel").addEventListener("click", () => dialog.close());
}
