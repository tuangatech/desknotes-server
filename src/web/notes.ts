// The note pages (spec 9.3 to 9.5, design 4.7). The server sends the frame and the data; the page's
// script draws it, and every change goes through /api/v1 with the session cookie.

import { Hono } from "hono";
import { html } from "hono/html";
import { validUid } from "../api/input";
import { noteCipher } from "../db/crypto";
import { focusOf } from "../db/focus";
import { itemTexts, listNotes, readNote, type Kind, type Store } from "../db/notes";
import { loadSettings } from "../db/settings";
import { hasConnected } from "../db/tokens";
import type { AppEnv } from "../http/env";
import { isFixed, kindFor, openTarget } from "../notes/fixed";
import { titleOf } from "../notes/text";
import { signedIn } from "./guard";
import { icon } from "./icons";
import { message, page, redirect } from "./page";

const COLORS = ["yellow", "green", "pink", "purple", "blue", "gray", "charcoal"] as const;

const store = (env: Env): Store => ({ db: env.DB, cipher: noteCipher(env) });

/** What an untitled note of each kind is called. */
const LABELS: Record<Kind, string> = { note: "Note", focus: "Focus", reminder: "Reminder" };

const colorOf = (color: string | null) => (COLORS as readonly string[]).find((name) => name === color) ?? "blue";

/** Shown until the first computer has connected. */
const getStarted = html`<section class="card started">
<h2>Get started</h2>
<ol class="steps">
<li><strong>Download the app</strong> <span class="soft">For Windows or Mac.</span> <a href="/download">Download</a></li>
<li><strong>Make a token</strong> <span class="soft">On your account page, one for each computer.</span> <a href="/account">Your account</a></li>
<li><strong>Paste it into the app</strong> <span class="soft">Your notes appear, and stay in step.</span></li>
</ol>
<p class="soft small">On a phone there is nothing to install: add this page to your home screen.</p>
</section>`;

/** The Focus or Reminders card at the top of My desk. The script fills its second line. */
const deskCard = (kind: "focus" | "reminder", notes: Parameters<typeof openTarget>[1]) => html`<li class="note-card" data-desk="${kind}" data-kind="${kind}" data-color="blue">
<a href="${openTarget(kind, notes)}">
<span class="row"><span class="chip">${icon(kind === "focus" ? "play" : "bell")}</span><span class="title">${kind === "focus" ? "Focus" : "Reminders"}</span><span class="badge warn" hidden>Not saved</span></span>
<span class="row at"><span class="what"></span><span class="time"></span><span class="open"></span></span>
</a>
</li>`;

export const notePages = new Hono<AppEnv>();

notePages.get("/", signedIn("active"), async (c) => {
  const account = c.get("account");
  const db = store(c.env);
  const [list, texts, settings, connected] = await Promise.all([
    listNotes(account, db),
    itemTexts(account, db),
    loadSettings(c.env.DB),
    hasConnected(c.env.DB, account),
  ]);
  return page(
    c,
    "My desk",
    html`<div class="list">
<header class="list-head">
<h1>My desk</h1>
<a id="new-note" class="button" href="/notes/new">${icon("plus")} Note</a>
<a class="button icon" href="/account" title="Account" aria-label="Account">${icon("person")}</a>
</header>
<ul class="cards fixed">${deskCard("focus", list.notes)}${deskCard("reminder", list.notes)}</ul>
<h2 id="label" class="label" hidden>Notes</h2>
<ul id="cards" class="cards"></ul>
<template id="check">${icon("check")}</template>
${connected ? "" : getStarted}
<p id="count" class="soft count" hidden></p>
<noscript><p class="error">The notes need JavaScript.</p></noscript>
</div>`,
    {
      nav: "none",
      app: "list",
      needs: ["/list.js", "/focus.js"],
      data: {
        account,
        maxNotes: settings.max_notes,
        maxNoteChars: settings.max_note_chars,
        focus: list.focus,
        notes: list.notes.map(({ uid, title, version, updated_at, color, kind }) => ({
          uid,
          title,
          version,
          updated_at,
          color,
          kind,
        })),
        texts,
      },
    },
  );
});

// Nothing is stored until something is typed.
/** The kind a link asks for: a Note unless it says otherwise. */
const askedKind = (query: string | undefined): Kind => (query === "focus" || query === "reminder" ? query : "note");

notePages.get("/new", signedIn("active"), async (c) => {
  const kind = askedKind(c.req.query("kind"));
  if (kind === "note") return redirect(`/notes/${crypto.randomUUID()}`);
  // There is one Focus and one Reminders: an old link for a new one goes to it.
  const { notes } = await listNotes(c.get("account"), store(c.env));
  return redirect(openTarget(kind, notes));
});

const DAYS = [
  [1, "Monday"],
  [2, "Tuesday"],
  [3, "Wednesday"],
  [4, "Thursday"],
  [5, "Friday"],
  [6, "Saturday"],
  [0, "Sunday"],
] as const;

/** The form behind + Reminder (spec 9.6): it only writes a line of the text. */
const reminderDialog = html`<dialog id="reminder">
<form novalidate>
<h2>New reminder</h2>
<label class="field">What <input id="reminder-what" type="text" autocomplete="off"></label>
<div class="often" role="radiogroup" aria-label="How often">
<label><input type="radio" name="often" value="once" checked> Once</label>
<label><input type="radio" name="often" value="repeat"> Repeat</label>
</div>
<label class="field" data-show="repeat">Repeat
<select id="reminder-repeat">
<option value="daily">Every day</option>
<option value="weekday">Weekdays</option>
<option value="days">Chosen days</option>
<option value="monthly">Monthly</option>
<option value="yearly">Yearly</option>
</select></label>
<div class="days" data-show="days" role="group" aria-label="Days">${DAYS.map(
  ([day, name]) => html`<button type="button" data-day="${day}" aria-pressed="false" aria-label="${name}">${name[0]}</button>`,
)}</div>
<label class="field" data-show="month">Day <input id="reminder-of-month" type="number" min="1" max="31"></label>
<label class="field" data-show="date">Date <input id="reminder-date" type="date"></label>
<label class="field">At <input id="reminder-time" type="time"></label>
<p class="writes">Writes: <code id="reminder-writes"></code></p>
<p id="reminder-problem" role="alert"></p>
<div class="actions"><button id="reminder-cancel" type="button">Cancel</button><button type="submit" class="primary">Add</button></div>
</form>
</dialog>`;

/** The header, the editors and the menu of one note or Focus: the script fills them. */
const noteFrame = (permanent: boolean, kind: Kind) => html`<div class="paper">
<header class="head">
<a class="back" href="/notes">${icon("back")}<span>My desk</span></a>
<span id="progress" class="progress" hidden><span id="segments"></span><span id="tally"></span></span>
<span id="editing" class="soft" hidden>Editing</span>
<span class="push"></span>
<button id="edit" type="button" class="icon" title="Edit the tasks" aria-label="Edit the tasks" hidden>${icon("pencil")}</button>
<button id="done" type="button" class="icon" title="Finish editing" aria-label="Finish editing" hidden>${icon("check")}</button>
<button id="colors" type="button" class="icon" title="Colour and more" aria-label="Colour and more" aria-expanded="false">${icon("palette")}</button>
</header>
<div id="palette" class="menu palette" hidden>
<div class="swatches">${COLORS.map(
  (color) => html`<button type="button" data-color="${color}" title="${color}" aria-label="${color}"></button>`,
)}</div>
<a href="/notes">${icon("grid")} My desk</a>
${permanent ? "" : html`<button id="delete" type="button" class="bad">${icon("trash")} Delete…</button>`}
</div>
<p id="gone" class="notice" hidden>This note was deleted. It cannot be edited.</p>
<p id="conflict" class="notice" hidden>Another device had changed this note. Its text was replaced, and is kept for a while and included in Download my data. <button type="button">OK</button></p>
<div id="rich" hidden></div>
<p id="hint" class="hint" hidden>One reminder on each line, like [3pm] Call Sam or [Tue Thu 3pm] Standup. They ring in the desktop app, not here.</p>
<div id="focus" hidden></div>
<textarea id="tasks" aria-label="Tasks, one a line" autocapitalize="sentences" hidden></textarea>
<div id="limits" class="limits" hidden><span id="length"></span><span id="count"></span></div>
<p id="status" role="status"></p>
${
  kind === "reminder"
    ? html`<button id="write-reminder" type="button">${icon("plus")} Reminder</button>${reminderDialog}`
    : html`<a id="add" href="/notes/new" title="New note" aria-label="New note">${icon("plus")}</a>`
}
<dialog id="confirm">
<form method="dialog">
<h2>Delete this note?</h2>
<p>It cannot be brought back here.</p>
<div class="actions"><button value="cancel">Cancel</button><button value="delete" class="danger">Delete</button></div>
</form>
</dialog>
</div>
<noscript><p class="error">The notes need JavaScript.</p></noscript>`;

notePages.get("/:uid", signedIn("active"), async (c) => {
  const uid = c.req.param("uid");
  if (!validUid(uid)) return message(c, "Not found", "There is no such note.", 404, ["/notes", "My desk"]);
  const account = c.get("account");
  const [{ note }, settings, focus] = await Promise.all([
    readNote(account, store(c.env), uid),
    loadSettings(c.env.DB),
    focusOf(c.env.DB, account),
  ]);
  const kind = note?.kind ?? kindFor(uid, askedKind(c.req.query("kind")));
  const color = colorOf(note?.color ?? null);
  // A deleted note's text is not shown: there are no pages for deleted notes.
  const content = note && !note.deleted ? await note.content() : "";
  const nonce = crypto.getRandomValues(new Uint8Array(16)).toBase64();
  c.set("styleNonce", nonce);
  const title = kind === "note" ? titleOf(content) : titleOf(content).replace(/^\[[ x]\]\s*/i, "");
  return page(c, title || LABELS[kind], noteFrame(uid === "main" || isFixed(uid), kind), {
    nav: "none",
    layout: "paper",
    color,
    kind,
    app: "note",
    needs: ["/list.js", "/focus.js"],
    data: {
      account,
      uid,
      kind,
      color: note?.color ?? null,
      version: note?.version ?? 0,
      content,
      deleted: note?.deleted ?? false,
      maxNoteChars: settings.max_note_chars,
      focus,
      nonce,
    },
  });
});
