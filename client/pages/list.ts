// My desk (spec 9.3): the Focus and Reminders cards, a card for each other note, unsent text marked
// and sent, and a reload when the account has changed elsewhere.

import { titleOf } from "../../src/notes/text";
import { focusCard } from "../clock";
import { isFixed, openTarget } from "../../src/notes/fixed";
import { reminderCard, untilNextMinute } from "../reminder";
import { el, make, pageData, when } from "../dom";
import { sendDrafts } from "../leftover";
import { connect, quietReload } from "../server";
import { drafts, readClocks, type StoredDraft } from "../store";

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

/** What is open: a number, or a grey check. */
function openMark(open: number): HTMLElement {
  if (open > 0) return make("span", "open pill", String(open));
  const check = el<HTMLTemplateElement>("#check").content.cloneNode(true);
  return make("span", "open none", check, make("span", "sr", "Nothing open"));
}

/** What a Focus or a Reminders is at. */
function itemsOf(note: Listed, unsent: string | undefined) {
  const text = unsent ?? data.texts[note.uid] ?? "";
  if (note.kind === "reminder") return reminderCard(text, Date.now());
  const { title, done, of } = focusCard(text, readClocks(account)[note.uid] ?? []);
  return { title: of === 0 ? null : title, at: "", open: of - done, of };
}

const hrefOf = (note: Listed) =>
  `/notes/${note.uid}${note.version === 0 && note.kind !== "note" ? `?kind=${note.kind}` : ""}`;

function card(note: Listed, unsent: string | undefined): HTMLElement {
  const link = make("a", "");
  link.href = hrefOf(note);
  const title = make("span", "title");
  const top = make("span", "row", title);
  const meta = make("span", "meta");
  meta.append(unsent === undefined ? when(note.updated_at) : make("span", "badge warn", "Not saved"));
  if (note.uid === "main") meta.append(make("span", "tag", "Main"));

  if (note.kind === "note") {
    title.textContent = (unsent === undefined ? note.title : titleOf(unsent)) || "New note";
  } else {
    const items = itemsOf(note, unsent);
    const none = items.of > 0 ? "All done" : note.kind === "focus" ? "New focus" : "New reminder";
    title.textContent = items.title ?? none;
    if (items.at) top.append(make("span", "time", items.at));
    meta.append(make("span", "sr", note.kind === "focus" ? "Focus" : "Reminder"), openMark(items.open));
  }
  link.append(top, meta);

  const item = make("li", "note-card", link);
  item.dataset["color"] = note.color ?? "blue";
  item.dataset["kind"] = note.kind;
  return item;
}

/** Fills the fixed card of a kind, and says which note it showed. */
function drawDesk(kind: "focus" | "reminder", notes: Listed[], unsent: Map<string, StoredDraft>): string | null {
  const item = el(`[data-desk="${kind}"]`);
  const target = openTarget(kind, notes);
  const uid = target.slice("/notes/".length).split("?")[0]!;
  const note = notes.find((one) => one.uid === uid);
  const draft = unsent.get(uid)?.text;
  const items = note ? itemsOf(note, draft) : null;
  el<HTMLAnchorElement>(`[data-desk="${kind}"] a`).href = note && !isFixed(uid) ? hrefOf(note) : target;
  item.dataset["color"] = note?.color ?? "blue";
  el(`[data-desk="${kind}"] .badge`).hidden = draft === undefined;
  const line = el(`[data-desk="${kind}"] .at`);
  const what = items?.title ?? (kind === "focus" && items && items.of > 0 ? "All done" : "");
  line.replaceChildren(make("span", "what", what), make("span", "time", items?.at ?? ""), openMark(items?.open ?? 0));
  return note ? uid : null;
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
  const atTop = [drawDesk("focus", notes, unsent), drawDesk("reminder", notes, unsent)];
  const cards = notes.filter((note) => !atTop.includes(note.uid)).map((note) => card(note, unsent.get(note.uid)?.text));
  // Only what differs is put in, so that a redraw each minute does not take the keyboard's place.
  const list = el("#cards");
  if (cards.length !== list.children.length || !cards.every((item, at) => item.isEqualNode(list.children[at]!))) {
    list.replaceChildren(...cards);
  }
  el("#label").hidden = cards.length === 0;
  // The fixed Focus and Reminders are not counted.
  const count = data.notes.filter((note) => !isFixed(note.uid)).length;
  // The limit is said only when it stops something: + Note is gone, and this says why.
  const full = count >= data.maxNotes;
  el("#count").textContent = `You have the most notes there can be (${data.maxNotes}). Delete one to make another.`;
  el("#count").hidden = !full;
  // Only a new note is stopped by it: the Focus and the Reminders are always there.
  el("#new-note").hidden = full;
}

/** Draws again as the minutes pass: a time gone by gives way to the next one. */
function eachMinute(): void {
  setTimeout(() => {
    draw();
    eachMinute();
  }, untilNextMinute(Date.now()));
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
eachMinute();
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

