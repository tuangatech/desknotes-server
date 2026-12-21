// All notes (spec 9.3): a card for each note, unsent text marked and sent, and a reload when the
// account has changed elsewhere.

import { titleOf } from "../../src/notes/text";
import { focusCard } from "../clock";
import { MOST_MARKS, reminderCard } from "../tasks";
import { isFixed } from "../../src/notes/fixed";
import { el, make, pageData, when } from "../dom";
import { sendDrafts } from "../leftover";
import { connect, quietReload } from "../server";
import { drafts, readClocks } from "../store";

interface Listed {
  uid: string;
  title: string;
  version: number;
  updated_at: string | null;
  color: string | null;
  kind: "note" | "focus" | "reminder";
}

interface Data {
  account: string;
  maxNotes: number;
  maxNoteChars: number;
  focus: unknown;
  notes: Listed[];
  /** The text of each Focus and Reminder, by uid. */
  texts: Record<string, string>;
}

const data = pageData<Data>()!;
const { account } = data;
const server = connect(account);

/** What of the list shows on the page: a change of it is a reason to reload. */
const signature = (maxNotes: unknown, maxNoteChars: unknown, focus: unknown, notes: Listed[]) =>
  JSON.stringify([
    maxNotes,
    maxNoteChars,
    focus,
    notes.map(({ uid, version, color, kind, title }) => [uid, version, color, kind, title]),
  ]);

const shown = signature(data.maxNotes, data.maxNoteChars, data.focus, data.notes);

function card(note: Listed, unsent: string | undefined): HTMLElement {
  const link = make("a", "");
  link.href = `/notes/${note.uid}${note.version === 0 && note.kind !== "note" ? `?kind=${note.kind}` : ""}`;
  const title = make("span", "title");
  const meta = make("span", "meta");
  meta.append(unsent === undefined ? when(note.updated_at) : make("span", "badge warn", "Not saved"));

  if (note.kind === "focus") {
    const text = unsent ?? data.texts[note.uid] ?? "";
    const { title: task, done, of } = focusCard(text, readClocks(account)[note.uid] ?? []);
    title.textContent = task;
    if (of > 0) {
      // A dash for each task, filled for those done: none when there are many.
      const dashes = make("b", "");
      if (of <= MOST_MARKS) for (let i = 0; i < of; i++) dashes.append(make("i", i < done ? "on" : ""));
      dashes.setAttribute("aria-hidden", "true");
      meta.append(make("span", "done-of", dashes, `${done} of ${of}`));
    }
    meta.append(make("span", "sr", "Focus"));
  } else if (note.kind === "reminder") {
    title.textContent = reminderCard(unsent ?? data.texts[note.uid] ?? "");
    meta.append(make("span", "sr", "Reminder"));
  } else {
    title.textContent = (unsent === undefined ? note.title : titleOf(unsent)) || "New note";
  }
  if (note.uid === "main") meta.append(make("span", "tag", "Main"));
  link.append(title, meta);

  const item = make("li", "note-card", link);
  item.dataset["color"] = note.color ?? "blue";
  item.dataset["kind"] = note.kind;
  return item;
}

function draw(): void {
  const unsent = new Map(drafts(account).map(({ uid, draft }) => [uid, draft]));
  // The main note is first.
  const notes = [...data.notes].sort((a, b) => Number(b.uid === "main") - Number(a.uid === "main"));
  // Text of notes the server does not have yet.
  for (const [uid, draft] of unsent) {
    if (notes.some((note) => note.uid === uid) || !/\S/.test(draft.text)) continue;
    notes.push({ uid, title: "", version: 0, updated_at: null, color: draft.color, kind: draft.kind });
  }
  el("#cards").replaceChildren(...notes.map((note) => card(note, unsent.get(note.uid)?.text)));
  if (notes.length === 0) el("#cards").replaceChildren(make("li", "soft none", "No notes yet. Press New."));
  // The fixed Focus and Reminders are not counted.
  const count = data.notes.filter((note) => !isFixed(note.uid)).length;
  // The limit is said only when it stops something: New is gone, and this says why.
  const full = count >= data.maxNotes;
  el("#count").textContent = `You have the most notes there can be (${data.maxNotes}). Delete one to make another.`;
  el("#count").hidden = !full;
  // Only a new note is stopped by it: the Focus and the Reminders are always there.
  el("#new-note").hidden = full;
}

async function send(): Promise<void> {
  const { sent } = await sendDrafts(account, server);
  if (sent > 0) quietReload();
}

async function check(): Promise<void> {
  const { status, body } = await server.call("GET", "/notes");
  if (status !== 200 || !body) return;
  const client = body["client"] as { max_notes: number; max_note_chars: number };
  const now = signature(client.max_notes, client.max_note_chars, body["focus"], body["notes"] as Listed[]);
  if (now !== shown) quietReload();
}

draw();
void send();
server.watch(
  () => void send().then(check),
  () => void check(),
);
// Another tab may have saved, or started a clock.
window.addEventListener("storage", draw);
// Coming back with the Back button shows the page as it was left.
window.addEventListener("pageshow", (event) => {
  if (event.persisted) quietReload();
});

// The New menu closes on a click elsewhere and on Escape.
const menu = el<HTMLDetailsElement>("#new");
document.addEventListener("click", (event) => {
  if (!menu.contains(event.target as Node)) menu.open = false;
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") menu.open = false;
});
