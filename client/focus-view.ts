// A Focus on its page (spec 9.5): the showing view, one row for each task with its clock, and the
// editing view, the plain text with its limits. The task whose clock runs or is paused is at the top
// with a large dial.

import { chime, readyChime } from "./chime";
import {
  type Clock,
  type Clocks,
  doneEdit,
  followed,
  goneOf,
  leftOf,
  matched,
  paused,
  reopenEdit,
  started,
  timeText,
} from "./clock";
import { el, make } from "./dom";
import { lengthAt, type Task, tasksOf } from "./tasks";

/** A task's time, and the limits of a Focus, set for the account. */
export type FocusSettings = { minutes: number; tasks: number; chars: number };

/** Past this many tasks, from elsewhere, the header counts them without a mark for each. */
const MOST_SEGMENTS = 8;
/** How often a running clock is drawn. */
const TICK_MS = 250;

const NAMESPACE = "http://www.w3.org/2000/svg";
/** The dial: its size, the middle and radius of its ring, and the ring's length. */
const DIAL = 72;
const MIDDLE = DIAL / 2;
const RADIUS = 32;
const AROUND = 2 * Math.PI * RADIUS;

const CHECK = "M3 8.5l3.5 3.5L13 4.5";
const PLAY = "M5 3.2l8 4.8-8 4.8z";
const PAUSE = "M4.5 3h2.4v10H4.5zM9.1 3h2.4v10H9.1z";

function shape(name: string, attributes: Record<string, string | number>): SVGElement {
  const made = document.createElementNS(NAMESPACE, name);
  for (const [key, value] of Object.entries(attributes)) made.setAttribute(key, String(value));
  return made;
}

function icon(className: string, path: string): SVGElement {
  const svg = shape("svg", { viewBox: "0 0 16 16", class: className, "aria-hidden": "true" });
  svg.append(shape("path", { d: path }));
  return svg;
}

function button(kind: string, label: string, pressed: (() => void) | null, text = ""): HTMLButtonElement {
  const made = make("button", kind, text);
  made.type = "button";
  made.title = label;
  made.setAttribute("aria-label", label);
  made.disabled = !pressed;
  if (pressed) made.addEventListener("click", pressed);
  return made;
}

/** Draws the time left of the task at the top; called again as it passes. */
function showTime(hero: Element, clock: Clock, now: number): void {
  const left = leftOf(clock, now);
  const time = hero.querySelector(".left");
  if (time) time.textContent = `${clock.phase === "paused" ? "Paused, " : ""}${timeText(left)} left`;
  // The ring fills clockwise with the time gone, like the hand of a clock.
  hero.querySelector(".gone")?.setAttribute("stroke-dasharray", `${goneOf(clock, now) * AROUND} ${AROUND}`);
  hero.classList.toggle("ending", left <= clock.total / 10);
}

export interface FocusView {
  /** The text was put there by the page, not typed. */
  textSet(): void;
  /** Whether the note can be edited, or the clocks, have changed. */
  redraw(): void;
  /** Opens the editing view: a new Focus starts in it. */
  edit(): void;
}

export interface FocusOptions {
  uid: string;
  settings: FocusSettings;
  /** The clocks of all the account's Focus notes. */
  load(): Clocks;
  save(all: Clocks): void;
  /** The text was typed or ticked. */
  onInput(): void;
}

export function focusView({ uid, settings, load, save, onInput }: FocusOptions): FocusView {
  const editor = el<HTMLTextAreaElement>("#tasks");
  const cards = el("#focus");
  const editButton = el<HTMLButtonElement>("#edit");
  const doneButton = el<HTMLButtonElement>("#done");
  const limits = { tasks: settings.tasks, chars: settings.chars };
  const taskMs = settings.minutes * 60 * 1000;
  let editing = false;
  /** How many tasks there were when the clocks were last matched. */
  let counted: number | null = null;
  let ticking: ReturnType<typeof setInterval> | undefined;
  /** The done task whose row is asking whether to run it again. */
  let asking: Task | null = null;
  /** The text before the edit under way, for the limits. */
  let kept = editor.value;
  // Vietnamese Telex and similar: the text is left alone until the composition ends.
  let composing = false;

  const mine = () => load()[uid] ?? [];

  function keep(clocks: Clock[]): void {
    const all = load();
    if (clocks.length > 0) all[uid] = clocks;
    else delete all[uid];
    save(all);
  }

  /** Keeps each clock with its task after the text has changed. */
  function follow(): void {
    const tasks = tasksOf(editor.value);
    const next = followed(mine(), tasks, counted);
    counted = tasks.length;
    if (next.changed) keep(next.clocks);
  }

  function start(task: Task): void {
    // The click that starts a clock is what lets it sound at zero.
    readyChime();
    save(started(load(), uid, task, taskMs, Date.now()));
    redraw();
  }

  function pause(): void {
    keep(paused(mine(), Date.now()));
    redraw();
  }

  /** Changes the text the same way as typing, so that it is saved. */
  function write(edit: ListEdit): void {
    editor.setRangeText(edit.insert, edit.from, edit.to, "preserve");
    kept = editor.value;
    redraw();
    onInput();
  }

  function ask(task: Task | null): void {
    asking = task;
    draw();
    // Enter should not start anything.
    cards.querySelector<HTMLButtonElement>(".again .no")?.focus();
  }

  /** The tick goes, and a new clock starts. */
  function again(task: Task): void {
    asking = null;
    if (editor.readOnly) return draw();
    write(reopenEdit(editor.value, task));
    const open = tasksOf(editor.value).find((one) => one.line === task.line);
    if (open && !open.done) start(open);
  }

  /** A click on the circle of an open task. */
  function markDone(task: Task): void {
    if (editor.readOnly) return;
    readyChime();
    write(doneEdit(editor.value, task));
    chime();
  }

  /** The task whose clock runs or is paused: the dial is the button that pauses it or goes on. */
  function heroOf(task: Task, clock: Clock, now: number): HTMLElement {
    const running = clock.phase === "running";
    const press = running ? pause : editor.readOnly ? null : () => start(task);
    const dial = button("dial", running ? "Pause" : "Go on", press);
    const ring = shape("svg", { viewBox: `0 0 ${DIAL} ${DIAL}`, class: "ring", "aria-hidden": "true" });
    const circle = { cx: MIDDLE, cy: MIDDLE, r: RADIUS };
    ring.append(
      shape("circle", { ...circle, class: "track" }),
      // From the top, clockwise.
      shape("circle", { ...circle, class: "gone", transform: `rotate(-90 ${MIDDLE} ${MIDDLE})` }),
    );
    dial.append(ring, icon("sign", running ? PAUSE : PLAY));
    const words = make("div", "words", make("span", "what", task.text), make("span", "left"));
    const hero = make("div", `hero ${clock.phase}`, dial, words);
    hero.dataset["line"] = String(task.line);
    showTime(hero, clock, now);
    return hero;
  }

  function rowOf(task: Task, clock: Clock | undefined, now: number, asked: boolean): HTMLElement {
    const what = make("span", "what", task.text);
    if (task.done) {
      const check = button("mark", "Run this again?", editor.readOnly ? null : () => ask(task));
      check.append(icon("", CHECK));
      const row = make("li", "task done", check, what);
      if (asked) {
        row.classList.add("asking");
        row.append(
          make(
            "div",
            "again",
            make("span", "", "Run this again?"),
            button("yes", "Run it again", () => again(task), "OK"),
            button("no", "Cancel", () => ask(null), "Cancel"),
          ),
        );
      }
      return row;
    }
    const mark = button("mark", "Mark done", editor.readOnly ? null : () => markDone(task));
    const row = make("li", "task", mark, what);
    // Stopped part way: what is left of its time.
    if (clock) row.append(make("span", "left", timeText(leftOf(clock, now))));
    const play = button("play", "Start", editor.readOnly ? null : () => start(task));
    play.append(icon("", PLAY));
    row.append(play);
    return row;
  }

  function drawCards(): void {
    const tasks = tasksOf(editor.value);
    const list = make("ul", "tasks");
    list.setAttribute("aria-label", "Tasks");
    if (tasks.length === 0) {
      list.append(make("li", "none", "No tasks yet"));
      cards.replaceChildren(list);
      return;
    }
    const own = matched(mine(), tasks, counted);
    const now = Date.now();
    // A question about a task that has changed meanwhile is gone.
    const asked = tasks.find((task) => task.done && task.line === asking?.line && task.text === asking.text);
    asking = asked ?? null;
    // The task whose clock runs or is paused goes to the top; the rest keep their order.
    const top = own.findIndex((clock) => clock !== undefined && clock.phase !== "stopped");
    list.append(...tasks.flatMap((task, at) => (at === top ? [] : [rowOf(task, own[at], now, task === asked)])));
    const clock = own[top];
    cards.replaceChildren(...(clock ? [heroOf(tasks[top]!, clock, now), list] : [list]));
  }

  /** A clock at zero: its task is ticked, the same way as by typing, so that it is saved. */
  function finish(): boolean {
    if (editor.readOnly) return false;
    const tasks = tasksOf(editor.value);
    const now = Date.now();
    const at = matched(mine(), tasks, counted).findIndex(
      (clock) => clock !== undefined && leftOf(clock, now) === 0,
    );
    if (at < 0) return false;
    write(doneEdit(editor.value, tasks[at]!));
    chime();
    return true;
  }

  /** Moves the running clock on, and ticks a task whose time is up. */
  function tick(): void {
    if (finish() || editing) return;
    for (const clock of mine()) {
      if (clock.phase !== "running") continue;
      const hero = cards.querySelector(`.hero[data-line="${clock.line}"]`);
      if (hero) showTime(hero, clock, Date.now());
    }
  }

  /** Runs the tick only while there is something for it to do. */
  function watch(): void {
    const now = Date.now();
    const needed = !editor.readOnly && mine().some((clock) => clock.phase === "running" || leftOf(clock, now) === 0);
    if (needed && ticking === undefined) ticking = setInterval(tick, TICK_MS);
    if (!needed && ticking !== undefined) {
      clearInterval(ticking);
      ticking = undefined;
    }
  }

  /** "1 of 3 done" in the header, with a mark for each task. */
  function drawProgress(): void {
    const tasks = tasksOf(editor.value);
    const done = tasks.filter((task) => task.done).length;
    el("#progress").hidden = editing || tasks.length === 0;
    el("#tally").textContent = `${done} of ${tasks.length} done`;
    const marks = tasks.length > MOST_SEGMENTS ? 0 : tasks.length;
    el("#segments").replaceChildren(...Array.from({ length: marks }, (_, at) => make("i", at < done ? "on" : "")));
  }

  function drawCounter(): void {
    const here = lengthAt(editor.value, editor.selectionEnd);
    const tasks = tasksOf(editor.value).length;
    const length = el("#length");
    const count = el("#count");
    length.textContent = `${here} / ${limits.chars}`;
    length.classList.toggle("over", here > limits.chars);
    count.textContent = `${tasks} / ${limits.tasks} tasks`;
    count.classList.toggle("over", tasks > limits.tasks);
  }

  function draw(): void {
    editor.hidden = !editing;
    cards.hidden = editing;
    editButton.hidden = editing || editor.readOnly;
    doneButton.hidden = !editing;
    el("#editing").hidden = !editing;
    el("#limits").hidden = !editing;
    el("#add").hidden = editing;
    drawProgress();
    if (editing) drawCounter();
    else drawCards();
    watch();
  }

  function redraw(): void {
    follow();
    draw();
  }

  function setEditing(on: boolean): void {
    editing = on && !editor.readOnly;
    asking = null;
    draw();
    if (editing) {
      editor.focus();
      editor.setSelectionRange(editor.value.length, editor.value.length);
      drawCounter();
    }
  }

  /** Cuts the edit back to what is allowed; true when nothing of it is left. */
  function limit(): boolean {
    const fit = FocusRules.limit(kept, editor.value, editor.selectionEnd, limits);
    const cut = fit.text !== editor.value;
    if (cut) {
      editor.value = fit.text;
      editor.setSelectionRange(fit.caret, fit.caret);
    }
    const nothing = cut && fit.text === kept;
    kept = fit.text;
    return nothing;
  }

  function typed(): void {
    redraw();
    onInput();
  }

  editor.addEventListener("compositionstart", () => {
    composing = true;
  });
  editor.addEventListener("compositionend", () => {
    composing = false;
    limit();
    typed();
  });
  editor.addEventListener("input", (event) => {
    const { isComposing, inputType } = event as InputEvent;
    if (composing || isComposing) return;
    // Undo only brings back what was there.
    if (inputType === "historyUndo" || inputType === "historyRedo") kept = editor.value;
    else if (limit()) return;
    typed();
  });
  document.addEventListener("selectionchange", () => {
    if (editing) drawCounter();
  });
  editButton.addEventListener("click", () => setEditing(true));
  doneButton.addEventListener("click", () => setEditing(false));
  window.addEventListener("keydown", (event) => {
    // The page's menu takes Escape first.
    if (event.key !== "Escape" || event.isComposing || event.defaultPrevented) return;
    if (editing) setEditing(false);
    else if (asking) ask(null);
  });

  return {
    textSet(): void {
      kept = editor.value;
      redraw();
    },
    redraw,
    edit: () => setEditing(true),
  };
}
