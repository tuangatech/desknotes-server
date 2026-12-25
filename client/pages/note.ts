// One note or Focus (spec 9.4, 9.5): the editor, saving and polling, the colour menu and delete.

import { isFixed } from "../../src/notes/fixed";
import { el, pageData } from "../dom";
import { noteEditor, type NoteEditor } from "../editor";
import { focusView, type FocusSettings, type FocusView } from "../focus-view";
import { reminderForm } from "../reminder-form";
import { connect } from "../server";
import { readClocks, readDraft, writeClocks, writeDraft } from "../store";
import { NoteSync, type Calls } from "../sync";
import { appended } from "../tasks";
import { changeBetween, moved } from "../text";

interface Data {
  account: string;
  uid: string;
  kind: "note" | "focus" | "reminder";
  color: string | null;
  version: number;
  content: string;
  deleted: boolean;
  maxNoteChars: number;
  focus: FocusSettings;
  nonce: string;
}

/** How often "Saved · just now" is looked at again. */
const STATUS_MS = 20_000;

const data = pageData<Data>()!;
const { account, uid, kind } = data;
/** The fixed Focus and Reminders cannot be deleted. If one is, from elsewhere, typing brings it back. */
const fixed = isFixed(uid);
const lockedBy = (deleted: boolean): boolean => deleted && !fixed;
const server = connect(account);
const path = `/notes/${uid}`;

const draft = readDraft(account, uid);
/** A colour picked here that the server may not have yet. */
let color = data.version === 0 ? (draft?.color ?? null) : null;
if (color) document.documentElement.dataset["color"] = color;

const calls: Calls = {
  read: (version) =>
    server.call("GET", path, version > 0 ? { headers: { "If-None-Match": `"${version}"` } } : {}),
  save: (content, baseVersion) =>
    server.call("PUT", path, { json: { content, base_version: baseVersion, kind } }),
};

let editor: NoteEditor | null = null;
/** A Reminder is typed in a plain textarea: whether an input method is part way through a character. */
let composingText = false;
let focus: FocusView | null = null;
const tasks = el<HTMLTextAreaElement>("#tasks");
/** What went wrong with something other than saving. */
let trouble = "";
/** Set once the editor exists. */
let ready = false;

const sync = new NoteSync(
  { version: data.version, content: data.content, deleted: data.deleted, draft, maxChars: data.maxNoteChars },
  calls,
  {
    show(text) {
      if (editor) editor.value = text;
      else {
        const change = changeBetween(tasks.value, text);
        const { selectionStart, selectionEnd } = tasks;
        tasks.value = text;
        tasks.setSelectionRange(moved(selectionStart, change), moved(selectionEnd, change));
        focus?.textSet();
      }
    },
    composing: () => editor?.composing ?? composingText,
    keep: (unsent) => writeDraft(account, uid, unsent && { ...unsent, kind, color }),
    changed: () => {
      if (ready) draw();
    },
    stored: () => void sendColor(),
  },
);

function draw(): void {
  const { text, problem } = sync.status();
  const status = el("#status");
  status.textContent = trouble || text;
  status.classList.toggle("problem", problem || trouble !== "");
  el("#gone").hidden = !lockedBy(sync.deleted);
  el("#conflict").hidden = !sync.conflict;
  const locked = lockedBy(sync.deleted);
  // A Reminder that cannot be edited takes no new line.
  const write = document.getElementById("write-reminder");
  if (write) write.hidden = locked;
  if (editor) editor.readOnly = locked;
  else if (tasks.readOnly !== locked) {
    tasks.readOnly = locked;
    focus?.redraw();
  }
}

// The editor of the note's kind.
if (kind === "focus") {
  tasks.value = sync.value;
  tasks.readOnly = lockedBy(sync.deleted);
  focus = focusView({
    uid,
    settings: data.focus,
    load: () => readClocks(account),
    save: (all) => writeClocks(account, all),
    onInput: () => sync.edited(tasks.value),
  });
  el("#focus").hidden = false;
  focus.textSet();
  // A new Focus starts in its editing view.
  if (data.version === 0) focus.edit();
} else if (kind === "reminder") {
  tasks.value = sync.value;
  tasks.readOnly = lockedBy(sync.deleted);
  tasks.hidden = false;
  tasks.setAttribute("aria-label", "Reminders, one a line");
  el("#hint").hidden = false;
  tasks.addEventListener("compositionstart", () => {
    composingText = true;
  });
  tasks.addEventListener("compositionend", () => {
    composingText = false;
    sync.edited(tasks.value);
  });
  tasks.addEventListener("input", (event) => {
    if (!composingText && !(event as InputEvent).isComposing) sync.edited(tasks.value);
  });
  if (data.version === 0) tasks.focus();
  reminderForm((line) => {
    if (tasks.readOnly) return;
    tasks.value = appended(tasks.value, line);
    tasks.scrollTop = tasks.scrollHeight;
    sync.edited(tasks.value);
  });
} else {
  const host = el("#rich");
  host.hidden = false;
  editor = noteEditor(host, data.nonce, () => sync.edited(editor!.value));
  editor.value = sync.value;
  editor.readOnly = lockedBy(sync.deleted);
  if (data.version === 0) editor.focus();
}
ready = true;
draw();

/** The colour picked before the note was first stored. */
async function sendColor(): Promise<void> {
  if (!color) return;
  const picked = color;
  const reply = await server.call("PATCH", path, { json: { color: picked } });
  if (reply.status === 200 && color === picked) color = null;
}

// The colour menu.
const palette = el("#palette");
const opener = el<HTMLButtonElement>("#colors");

function openPalette(open: boolean): void {
  palette.hidden = !open;
  opener.setAttribute("aria-expanded", String(open));
}

opener.addEventListener("click", () => openPalette(palette.hidden === true));
document.addEventListener("click", (event) => {
  const target = event.target as Node;
  if (!palette.contains(target) && !opener.contains(target)) openPalette(false);
});
// Captured, so that Escape closes the menu before anything else takes it.
window.addEventListener(
  "keydown",
  (event) => {
    if (event.key !== "Escape" || palette.hidden === true) return;
    event.preventDefault();
    openPalette(false);
  },
  true,
);
for (const swatch of palette.querySelectorAll<HTMLButtonElement>("button[data-color]")) {
  swatch.addEventListener("click", async () => {
    color = swatch.dataset["color"]!;
    document.documentElement.dataset["color"] = color;
    openPalette(false);
    // A note that is not stored yet gets it with its first save.
    if (sync.version === 0) return void sync.push();
    await sendColor();
    trouble = color ? "Colour not saved" : "";
    draw();
  });
}

// Delete: what is unsent is saved first, so that it is in the backups and the deleted note.
const confirmDelete = el<HTMLDialogElement>("#confirm");
document.getElementById("delete")?.addEventListener("click", () => {
  openPalette(false);
  confirmDelete.returnValue = "cancel";
  confirmDelete.showModal();
});
confirmDelete.addEventListener("close", async () => {
  if (confirmDelete.returnValue !== "delete") return;
  trouble = "";
  await sync.push();
  if (sync.dirty) {
    trouble = "Not deleted: the text could not be saved first";
    return draw();
  }
  if (sync.version > 0) {
    const reply = await server.call("DELETE", path);
    if (reply.status !== 200) {
      trouble = "Not deleted. Try again.";
      return draw();
    }
  }
  sync.stop();
  writeDraft(account, uid, null);
  const clocks = readClocks(account);
  delete clocks[uid];
  writeClocks(account, clocks);
  location.assign("/notes");
});

el("#conflict button").addEventListener("click", () => sync.dismissConflict());

// Send at once when the page is left or hidden.
window.addEventListener("blur", () => void sync.push());
window.addEventListener("pagehide", () => void sync.push());
document.addEventListener("visibilitychange", () => {
  if (document.hidden) void sync.push();
});
window.addEventListener("pageshow", (event) => {
  if (event.persisted) sync.wake();
});
// Another tab may have started a clock, which pauses this one.
window.addEventListener("storage", () => focus?.redraw());
server.watch(
  () => sync.wake(),
  () => void sync.poll(),
);
setInterval(draw, STATUS_MS);
if (sync.dirty) void sync.push();
