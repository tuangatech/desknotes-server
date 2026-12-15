// All notes (spec 9.3): a card for each note, unsent text marked and sent, and a reload when the
// account has changed elsewhere.

import { titleOf } from "../../src/notes/text";
import { focusCard } from "../clock";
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
  kind: "note" | "focus";
}

interface Data {
  account: string;
  maxNotes: number;
  maxNoteChars: number;
  focus: unknown;
  notes: Listed[];
  /** The text of each Focus, by uid. */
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
  link.href = `/notes/${note.uid}${note.version === 0 && note.kind === "focus" ? "?kind=focus" : ""}`;
  const title = make("span", "title");

  if (note.kind === "focus") {
    const text = unsent ?? data.texts[note.uid] ?? "";
    const { title: task, done, of } = focusCard(text, readClocks(account)[note.uid] ?? []);
    title.textContent = task;
    link.append(title);
    if (of > 0) {
      const bar = make("progress", "");
      bar.max = of;
      bar.value = done;
      bar.setAttribute("aria-label", `${done} of ${of} done`);
      link.append(make("span", "bar", bar, make("span", "soft", `${done} of ${of}`)));
    }
  } else {
    title.textContent = (unsent === undefined ? note.title : titleOf(unsent)) || "New note";
    link.append(title);
  }

  const meta = make("span", "meta soft");
  if (note.uid === "main") meta.append(make("span", "badge", "Main"));
  if (note.kind === "focus") meta.append(make("span", "badge", "Focus"));
  if (unsent !== undefined) meta.append(make("span", "badge warn", "Not saved"));
  else meta.append(when(note.updated_at));
  link.append(meta);

  const item = make("li", "card note-card", link);
  item.dataset["color"] = note.color ?? "blue";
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
  const count = data.notes.length;
  el("#count").textContent = `${count} of ${data.maxNotes} notes`;
  el("#new").hidden = count >= data.maxNotes;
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
