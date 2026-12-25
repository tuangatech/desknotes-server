// The public pages: homepage, download, guide, privacy and terms (spec 9.1). Privacy and terms are
// drafts until the owner approves them (step S6).

import { Hono, type Context } from "hono";
import { html } from "hono/html";
import { DELETE_DAYS } from "../db/accounts";
import { loadSettings } from "../db/settings";
import type { AppEnv } from "../http/env";
import { sessionOf } from "../http/session";
import { openToAll } from "./guard";
import { contactLink, page, redirect, type Html, type Nav } from "./page";

const REPOSITORY = "https://github.com/tuangatech/desknotes";
const RELEASES = `${REPOSITORY}/releases`;

/** A signed-in visitor gets the links of the signed-in pages. */
async function navOf(c: Context<AppEnv>): Promise<Nav> {
  return (await sessionOf(c)) ? "user" : "public";
}

/** A page of this file, with the footer. */
async function sitePage(c: Context<AppEnv>, title: string, path: string, body: Html) {
  return page(c, title, body, { nav: await navOf(c), current: path, footer: true, layout: "site" });
}

const step = (number: number, title: string, text: string) => html`<li class="card">
<span class="num">${number}</span><h3>${title}</h3><p class="soft">${text}</p></li>`;

const connectSteps = [
  ["Make a token", "On your account page, one for each computer."],
  ["Paste it into the app", "Your notes appear, and stay in step."],
] as const;

/** A drawing of three small windows on a desktop. */
const picture = html`<div class="desk" role="img" aria-label="Three small note windows on a desktop">
<div class="win one paper-yellow"><b>Việc cần làm 😎</b>* [x] Renew the passport<br>* [ ] Book the train<br>* [ ] Call the dentist<br><br>🍔 Hà Đà, Friday noon</div>
<div class="win two paper-blue"><div class="clock"><span class="ring"></span><div><b>Plan the trip</b><small>14:31 left</small></div></div><div class="list"><s>Water the plants</s><br>Reply to Lan</div></div>
<div class="win three paper-green"><b>Recipes to try</b>- Lemon rice<br>- Tofu with basil</div>
</div>`;

const FEATURES = [
  ["yellow", "Stays on top", "Small windows that sit over your work."],
  ["blue", "Same everywhere", "Every computer, and the web page on your phone."],
  ["green", "Lists and checkboxes", "Lists continue on Enter. Tap [ ] to tick."],
  ["purple", "Focus", "A task list with a countdown, nothing else."],
  ["pink", "Replaced text is kept", "What a save overwrites stays in your download for a while."],
] as const;

export const sitePages = new Hono<AppEnv>();

sitePages.get("/", openToAll, async (c) => {
  if (await sessionOf(c)) return redirect("/notes");
  const { contact } = await loadSettings(c.env.DB);
  return sitePage(
    c,
    "Small notes that stay on your screen",
    "/",
    html`<section class="hero">
<div class="words">
<h1>Small notes that stay on your screen.</h1>
<p class="lead">Write once on Windows or Mac, read and tick it off on your phone.</p>
<div class="actions"><a class="button primary big" href="/signin">Sign in</a><a class="button big" href="/download">Download</a></div>
<p class="soft small">Accounts are by invitation.${contact ? html` To ask for one: ${contactLink(contact)}` : ""}</p>
</div>
${picture}
</section>
<section class="band"><h2>Start in three steps</h2>
<ol class="grid three">
${step(1, "Download the app", "For Windows or Mac.")}
${connectSteps.map(([title, text], at) => step(at + 2, title, text))}
</ol></section>
<section><h2>What it does</h2>
<div class="grid features">${FEATURES.map(
      ([color, title, text]) => html`<div class="tile paper-${color}"><h3>${title}</h3><p>${text}</p></div>`,
    )}</div></section>
<section class="band"><h2>What it is not</h2>
<div class="grid two">
<div class="card"><h3>Not end-to-end encrypted</h3><p class="soft">Notes are stored encrypted, but whoever runs the server can read them. Do not keep passwords here.</p></div>
<div class="card"><h3>Free, best effort</h3><p class="soft">No guarantee and no paid support. Your data is one download away at any time.</p></div>
</div></section>`,
  );
});

/** The card of one system's installer, with what its warning looks like. */
const system = (name: string, file: string, steps: Html[]) => html`<div class="card">
<h2>${name}</h2>
<p class="soft small">${file}</p>
<a class="button primary big wide" href="${RELEASES}/latest">Download for ${name}</a>
<h3>If your computer warns you</h3>
<p class="soft small">The installers are not signed, so the first start asks you to confirm.</p>
<ol class="numbered">${steps.map((one) => html`<li>${one}</li>`)}</ol>
</div>`;

const INSTALLERS = {
  windows: system("Windows", "Windows 10 and 11 · installer (.exe)", [
    html`Open the downloaded file.`,
    html`On “Windows protected your PC”, press <b>More info</b>.`,
    html`Press <b>Run anyway</b>.`,
  ]),
  mac: system("Mac", "macOS · disk image (.dmg)", [
    html`Drag DeskNotes to Applications and open it once. macOS refuses.`,
    html`Open <b>System Settings → Privacy &amp; Security</b>.`,
    html`Press <b>Open Anyway</b>.`,
  ]),
};

/** The system to offer: the one asked for, else the browser's own. null when it cannot be told, as on a phone. */
function systemOf(asked: string | undefined, userAgent: string): keyof typeof INSTALLERS | null {
  if (asked === "windows" || asked === "mac") return asked;
  if (userAgent.includes("Windows NT")) return "windows";
  return userAgent.includes("Macintosh") ? "mac" : null;
}

/** One card and a way to the other, or both cards. */
function installers(own: keyof typeof INSTALLERS | null): Html {
  if (own === null) return html`<div class="grid two">${INSTALLERS.windows}${INSTALLERS.mac}</div>`;
  const [other, name] = own === "windows" ? ["mac", "Mac"] : ["windows", "Windows"];
  return html`<div class="one-system">${INSTALLERS[own]}
<p><a class="more" href="/download?os=${other}">For ${name} instead →</a></p></div>`;
}

sitePages.get("/download", openToAll, async (c) => {
  const { latest_app } = await loadSettings(c.env.DB);
  const own = systemOf(c.req.query("os"), c.req.header("User-Agent") ?? "");
  const body = latest_app
    ? html`<section class="wrap">
<h1>Download DeskNotes</h1>
<p class="soft">Version ${latest_app} · <a href="${RELEASES}/latest">What is new</a> · <a href="${RELEASES}">All versions on GitHub</a></p>
${installers(own)}
<h2>Then connect it</h2>
<ol class="grid two">${connectSteps.map(([title, text], at) => step(at + 1, title, text))}</ol>
</section>`
    : html`<section class="wrap narrow">
<h1>Download DeskNotes</h1>
<div class="tile paper-blue"><h3>The apps are not out yet</h3><p>The Windows and Mac apps are coming. Until then, your notes work right here in the browser.</p></div>
<a class="button primary big wide" href="/notes">Open my notes</a>
<p class="soft">On an iPhone there is nothing to install: add the web page to your home screen.</p>
<p><a class="more" href="/guide#iphone">How to add it →</a></p>
</section>`;
  return sitePage(c, "Download", "/download", body);
});

const TOPICS = [
  ["connect", "Connect a computer"],
  ["key", "A lost account key"],
  ["iphone", "Add to an iPhone home screen"],
  ["lists", "Lists and checkboxes"],
  ["focus", "Focus"],
  ["reminders", "Reminders"],
  ["text", "Replaced or deleted text"],
  ["update", "“My note did not update”"],
  ["token", "“Token refused”"],
  ["data", "Download or delete your data"],
] as const;

sitePages.get("/guide", openToAll, async (c) => {
  const { deleted_days, contact } = await loadSettings(c.env.DB);
  const topic = (id: (typeof TOPICS)[number][0], body: Html) =>
    html`<section id="${id}"><h2>${TOPICS.find(([one]) => one === id)![1]}</h2>${body}</section>`;
  return sitePage(
    c,
    "Guide",
    "/guide",
    html`<div class="guide">
<aside><h1>Guide</h1><ul>${TOPICS.map(([id, title]) => html`<li><a href="#${id}">${title}</a></li>`)}</ul></aside>
<div>
${topic(
  "connect",
  html`<p>Each computer signs in with its own token.</p>
<ol class="numbered">
<li><b class="step-title">Make a token</b> <span class="soft">Open <a href="/account">your account</a>, type a name such as “Work laptop”, press Make a token.</span></li>
<li><b class="step-title">Copy it</b> <span class="soft">It is shown once. If you lose it, revoke it and make another.</span></li>
<li><b class="step-title">Paste it into the app</b> <span class="soft">In My desk, open Settings, paste the token and press Connect.</span></li>
</ol>
<div class="tile paper-yellow"><h3>Good to know</h3><p>A token can read and write your notes and Focus settings, and nothing else. It cannot open your account page or download your data.</p></div>`,
)}
${topic(
  "key",
  html`<p>Ask the person who invited you for a new link. Using it gives you a new key and signs out every browser. Your computers keep working.</p>`,
)}
${topic(
  "iphone",
  html`<ol class="numbered">
<li>Open your notes in Safari and sign in.</li>
<li>Press the <b>Share</b> button, then <b>Add to Home Screen</b>.</li>
</ol>
<p>It then opens like an app. It needs a connection to open.</p>`,
)}
${topic(
  "lists",
  html`<p>A line that starts with <code>-</code>, <code>*</code>, <code>1.</code> or <code>[ ]</code> is a list line. Enter continues the list; Enter on an empty item ends it. On a computer, Tab and Shift+Tab indent.</p>
<p>Click or tap <code>[ ]</code> to tick it, and again to untick it.</p>`,
)}
${topic(
  "focus",
  html`<p>A Focus is a short task list, one task a line. The pencil edits the tasks; the play button starts a task’s clock. One clock runs at a time, and at zero the task is ticked.</p>
<p>A Focus has no limit on tasks. The task time and the length of a task are set on <a href="/account">your account page</a> or in the app. A clock stays on the device that started it.</p>
<p>There is one Focus and one Reminders. They are the two cards at the top of <strong>My desk</strong>.</p>`,
)}
${topic(
  "reminders",
  html`<p>A Reminder is a list, one reminder on each line, that starts with its time in brackets: <code>[3pm] Call Sam</code> or <code>[Tue Thu 3pm] Standup</code>. The desktop app rings it at that time.</p>
<p>On the web, <strong>+ Reminder</strong> writes a line for you, or type it yourself. Nothing rings in a browser or on a phone.</p>`,
)}
${topic(
  "text",
  html`<p>Text that a save replaced is kept for a while, and a deleted note is kept for ${deleted_days} days. Neither is shown on these pages.</p>
<p>To get it back, press <b>Download my data</b> on your account page, open the file, search for the words, and copy them into a note.</p>`,
)}
${topic(
  "update",
  html`<p>A computer asks for changes about every 30 seconds while you are using another device, and otherwise every 5 minutes. Click a note window to ask at once. The web page asks when you open it or come back to it.</p>
<p>A note that says “Not saved” has not reached the server yet: leave it open until you have a connection.</p>`,
)}
${topic(
  "token",
  html`<p>The token was revoked, or the account is suspended or being deleted. Make a new token on your account page and paste it into the app. Text that was not sent stays on the computer.</p>`,
)}
${topic(
  "data",
  html`<p>Your account page has <b>Download my data</b>: one file with your account, every note and every backup. It also has <b>Delete account</b>: everything is removed ${DELETE_DAYS} days later, and until then you can sign in and cancel.</p>
${contact ? html`<p>Anything else: ${contactLink(contact)}</p>` : ""}`,
)}
</div>
</div>`,
  );
});

/** A page of plain text, marked as a draft. */
const legal = (title: string, parts: [string, Html][]) => html`<section class="wrap narrow legal">
<p><span class="badge warn">Draft for approval</span></p>
<h1>${title}</h1>
${parts.map(([heading, body]) => html`<h2>${heading}</h2>${body}`)}
</section>`;

sitePages.get("/privacy", openToAll, async (c) => {
  const { contact, deleted_days } = await loadSettings(c.env.DB);
  return sitePage(
    c,
    "Privacy",
    "/privacy",
    legal("Privacy", [
      [
        "What we keep",
        html`<p>Your email address, so that the person who runs the service knows who is who. The country and region of your latest visit. Your notes, stored encrypted, with the text a save replaced. The names you give your computers, their system and app version, and when each was last used. When your account was made and last used.</p>`,
      ],
      [
        "What we do not keep",
        html`<p>No IP address: the location is worked out from it and only the location is kept. No name, no photo, no password. No advertising and no tracking.</p>`,
      ],
      [
        "In your browser",
        html`<p>One cookie keeps you signed in. Text not yet saved and Focus clocks are kept in the browser until you sign out.</p>`,
      ],
      [
        "Who can read your notes",
        html`<p>You, and whoever runs the service. Notes are <b>not</b> end-to-end encrypted. Do not keep passwords in them.</p>`,
      ],
      [
        "Text you erase",
        html`<p>It stays in the note’s backups until they are removed to make room or after 90 days; the newest 3 backups of a note stay as long as the note does.</p>`,
      ],
      [
        "Deleting",
        html`<p>A deleted note is removed after ${deleted_days} days. A deleted account is removed after ${DELETE_DAYS} days, and every copy, our backups included, is gone within 4 weeks of your request. An account that never held any text and has not been seen for 90 days is removed.</p>`,
      ],
      [
        "Sharing",
        html`<p>We give your data to nobody else.</p>`,
      ],
      [
        "Your data and questions",
        html`<p>You can download everything from your account page at any time.${contact ? html` Questions and requests: ${contactLink(contact)}.` : ""}</p>`,
      ],
    ]),
  );
});

sitePages.get("/terms", openToAll, async (c) => {
  const { contact } = await loadSettings(c.env.DB);
  return sitePage(
    c,
    "Terms",
    "/terms",
    legal("Terms", [
      ["The service", html`<p>DeskNotes Community is free, by invitation, and run by one person. You may use it and its app for anything lawful, at work too.</p>`],
      [
        "No guarantee",
        html`<p>It is offered as it is, on a best-effort basis. It can be slow, stop for a time, lose data or end. Keep your own copy of anything that matters: <b>Download my data</b> gives you all of it. There is one copy of the database, with a short restore history.</p>`,
      ],
      [
        "What you agree not to do",
        html`<p>Do not keep passwords or anything unlawful in it, try to reach other people’s data, or load the service with automated requests beyond what the app makes.</p>`,
      ],
      [
        "Accounts",
        html`<p>Your account is for you. Keep your key and tokens to yourself. An account that harms the service or breaks these terms may be suspended or removed. A suspended account can still download its data or delete itself.</p>`,
      ],
      [
        "Changes and the end",
        html`<p>These terms and the limits may change. If the service is to end, we mean to say so ahead, so that you can download your data.</p>`,
      ],
      ["Questions", html`<p>${contact ? contactLink(contact) : html`Ask the person who invited you.`}</p>`],
    ]),
  );
});
