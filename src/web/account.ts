// The account page and its forms (spec 9.2). What destroys something asks first: a <details> to open
// before the button, which needs no script.

import { Hono, type Context } from "hono";
import { html, raw } from "hono/html";
import { CLEARED_COOKIE, sessionCookie } from "../auth/session";
import { hashSecret, newAccountKey, newToken } from "../auth/token";
import { isAdmin } from "../admin/who";
import { cancelDelete, DELETE_DAYS, endSessions, replaceKey, requestDelete, type Account } from "../db/accounts";
import { focusOf, setFocus } from "../db/focus";
import { notePresence } from "../db/presence";
import { loadSettings } from "../db/settings";
import { addToken, listComputers, revokeToken, type ComputerRow } from "../db/tokens";
import { storageUsed, type Usage } from "../db/usage";
import type { AppEnv } from "../http/env";
import { logError } from "../http/errors";
import { FOCUS_CHOICES, parseFocus, type FocusSettings } from "../notes/focus";
import { MAX_TOKENS, MB, type Settings } from "../settings";
import { formOf, signedIn } from "./guard";
import { message, page, redirect, size, time, type Html } from "./page";
import { keyPage } from "./public";

const NAME_CHARS = 32;
const TOKEN_ID = /^[a-z0-9-]{1,36}$/;
const SYSTEMS: Record<string, string> = { windows: "Windows", mac: "Mac" };

export const systemName = (system: string | null): string => (system ? (SYSTEMS[system] ?? system) : "Not used yet");

/** A button that shows its consequence before it can be pressed. */
function confirmed(label: string, action: string, warning: string, yes: string): Html {
  return html`<details class="confirm">
<summary>${label}</summary>
<form method="post" action="${action}">
<p>${warning}</p>
<button class="danger">${yes}</button>
</form>
</details>`;
}

const signOutForm = html`<form method="post" action="/logout"><button>Sign out of this browser</button></form>`;

/** The computers with a token, and the form for one more. */
function computersSection(computers: ComputerRow[]): Html {
  const rows = computers.map(
    (computer) => html`<li>
<strong>${computer.name}</strong>
<span class="soft small">${systemName(computer.system)}${computer.app_version ? ` · app ${computer.app_version}` : ""}${
      computer.last_used_at ? html` · last used ${time(computer.last_used_at)}` : ""
    }</span>
${confirmed("Revoke", `/account/tokens/${computer.id}/revoke`, "This computer stops syncing.", "Yes, revoke")}
</li>`,
  );
  return html`<section class="card">
<h2>Computers</h2>
<p class="soft small">Each computer has its own token. Revoke one if a computer is lost.</p>
${rows.length > 0 ? html`<ul class="rows">${rows}</ul>` : html`<p>No computer has a token yet.</p>`}
${
  computers.length < MAX_TOKENS
    ? html`<form method="post" action="/account/tokens" class="inline">
<label>Name of a new computer <input name="name" maxlength="${NAME_CHARS}" placeholder="Work laptop" required></label>
<button class="primary">Make a token</button>
</form>`
    : html`<p>You have ${MAX_TOKENS} tokens, the most there can be. Revoke one to make another.</p>`
}
</section>`;
}

const FOCUS_LABELS: [keyof FocusSettings, string, string][] = [
  ["minutes", "Task time", " minutes"],
  ["tasks", "Tasks in a Focus", ""],
  ["chars", "Characters in a task", ""],
];

/** The Focus settings, the same on every computer and phone (spec 9.5). */
function focusSection(settings: FocusSettings): Html {
  return html`<section class="card" id="focus">
<h2>Focus</h2>
<p class="soft small">The same on all your computers and phones.</p>
<form method="post" action="/account/focus">
<div class="grid three">${FOCUS_LABELS.map(
    ([name, label, unit]) => html`<label>${label} <select name="${name}">${FOCUS_CHOICES[name].map(
      (value) => html`<option value="${value}"${value === settings[name] ? raw(" selected") : ""}>${value}${unit}</option>`,
    )}</select></label>`,
  )}</div>
<button>Save</button>
</form>
</section>`;
}

const meter = (label: string, value: string, used: number, most: number) => html`<li>
<span class="split"><span>${label}</span> <span class="soft">${value}</span></span>
<progress max="${most}" value="${Math.min(used, most)}">${value}</progress>
</li>`;

/** What the account takes up, against its limits. */
function storageSection(usage: Usage, settings: Settings): Html {
  const notes = settings.note_storage_mb * MB;
  const backups = settings.backup_storage_mb * MB;
  return html`<section class="card">
<h2>Storage used</h2>
<ul class="meters">
${meter("Notes", `${usage.notes} of ${settings.max_notes}`, usage.notes, settings.max_notes)}
${meter("Text, deleted notes included", `${size(usage.noteBytes)} of ${size(notes)}`, usage.noteBytes, notes)}
${meter("Backups", `${size(usage.backupBytes)} of ${size(backups)}`, usage.backupBytes, backups)}
</ul>
<p class="soft small">Old backups are removed automatically.</p>
</section>`;
}

const dataSection = html`<section class="card split-card">
<div><h2>Your data</h2>
<p class="soft small">One JSON file with your account, every note and every backup, as readable text.</p></div>
<button id="download" type="button" disabled>Download my data</button>
<p id="download-status" role="status"></p>
<noscript><p>Downloading needs JavaScript.</p></noscript>
</section>`;

const deleteSection = html`<section class="card danger-zone">
<h2>Delete account</h2>
<p class="soft small">Computers stop syncing at once. Your notes, backups and tokens are removed ${DELETE_DAYS} days later, and every
copy is gone within 3 weeks. Until the removal you can sign in and cancel.</p>
<form method="post" action="/account/delete" class="inline">
<label>Type <strong>delete</strong> to confirm <input name="confirm" autocomplete="off" autocapitalize="off" required></label>
<button class="danger">Delete account</button>
</form>
</section>`;

/** The account page in its frame: the script needs the account's id to tidy up on signing out. */
function framed(c: Context<AppEnv>, owner: Account, body: Html) {
  return page(c, "Your account", html`<div class="column"><h1>Your account</h1><p class="soft">${owner.email}</p>${body}</div>`, {
    app: "account",
    nav: owner.status === "active" ? "user" : "brand",
    current: "/account",
    footer: true,
    data: { account: owner.id },
  });
}

/** The page for a user whose account is on its way out: cancel or sign out only. */
function deletingPage(c: Context<AppEnv>, owner: Account) {
  const own = owner.deleted_by === "user";
  return framed(
    c,
    owner,
    html`<p class="error">${own ? "You asked for this account to be deleted." : "An administrator deleted this account."}
${owner.delete_after ? html`It will be removed after ${time(owner.delete_after)}.` : ""}</p>
${own ? html`<form method="post" action="/account/delete/cancel"><button class="primary">Cancel the deletion</button></form>` : ""}
${signOutForm}`,
  );
}

/** The account page, as much of it as the account's state allows. */
async function accountPage(c: Context<AppEnv>) {
  const { owner } = c.get("session");
  if (owner.status === "deleting") return deletingPage(c, owner);

  if (owner.status === "suspended") {
    return framed(
      c,
      owner,
      html`<p class="error">This account is suspended. You can download your data or delete the account.</p>
${dataSection}
${deleteSection}
<section class="card"><h2>Sign-in</h2>${signOutForm}</section>`,
    );
  }

  const account = c.get("account");
  const [computers, usage, settings, focus] = await Promise.all([
    listComputers(c.env.DB, account),
    storageUsed(c.env.DB, account),
    loadSettings(c.env.DB),
    focusOf(c.env.DB, account),
  ]);
  return framed(
    c,
    owner,
    html`${
      owner.key_replaced_at
        ? html`<p class="notice">Your account key was last replaced by a one-time link on ${time(owner.key_replaced_at)}.</p>`
        : ""
    }
${isAdmin(c.env, owner.email) ? html`<p><a class="button" href="/admin">Admin pages</a></p>` : ""}
${computersSection(computers)}
${focusSection(focus)}
${storageSection(usage, settings)}
${dataSection}
<section class="card">
<h2>Sign-in</h2>
<ul class="rows">
<li><span class="what">Sign out of this browser</span><form method="post" action="/logout"><button>Sign out</button></form></li>
<li><span class="what">New account key<br><span class="soft small">The old one stops working. Computers keep syncing.</span></span>
${confirmed(
  "New key",
  "/account/key",
  "The old key stops working and other browsers are signed out. Computers keep syncing.",
  "Yes, make a new key",
)}</li>
<li><span class="what">Sign out everywhere<br><span class="soft small">Every browser, this one too.</span></span>
${confirmed(
  "Sign out all",
  "/account/signout",
  "Every browser is signed out, this one too. Computers keep syncing.",
  "Yes, sign out everywhere",
)}</li>
</ul>
</section>
${deleteSection}`,
  );
}

/** A name as typed, on one line, or null when it is empty or too long. */
function computerName(input: string): string | null {
  const name = input.replace(/[\p{Cc}\s]+/gu, " ").trim();
  const length = [...name].length;
  return length >= 1 && length <= NAME_CHARS ? name : null;
}

export const accountPages = new Hono<AppEnv>();

accountPages.get("/", signedIn("active", "suspended", "deleting"), accountPage);

accountPages.post("/tokens", signedIn("active"), async (c) => {
  const name = computerName((await formOf(c)).get("name") ?? "");
  if (!name) return message(c, "No token made", `Give the computer a name of 1 to ${NAME_CHARS} characters.`, 422);
  const token = newToken();
  const made = await addToken(
    c.env.DB,
    c.get("account"),
    { id: crypto.randomUUID(), hash: await hashSecret(token), name },
    MAX_TOKENS,
  );
  if (!made) return message(c, "No token made", `You have ${MAX_TOKENS} tokens already. Revoke one first.`, 409);
  return page(
    c,
    "Your token",
    html`<section class="narrow card">
<h1>Your token for “${name}”</h1>
<p>Paste it into DeskNotes on <strong>${name}</strong>. It is shown this once.</p>
<p class="secret"><code id="secret">${token}</code></p>
<button type="button" class="primary wide" data-copy="secret" hidden>Copy token</button>
<a class="button wide" href="/account">Back to your account</a>
</section>`,
    { nav: "user", app: "account", data: { account: c.get("account") } },
  );
});

accountPages.post("/tokens/:id/revoke", signedIn("active"), async (c) => {
  const id = c.req.param("id");
  if (!TOKEN_ID.test(id) || !(await revokeToken(c.env.DB, c.get("account"), id))) {
    return message(c, "Not found", "There is no such token.", 404);
  }
  return redirect("/account");
});

accountPages.post("/focus", signedIn("active"), async (c) => {
  const form = await formOf(c);
  const settings = parseFocus(
    Object.fromEntries(FOCUS_LABELS.map(([name]) => [name, Number(form.get(name) ?? "")])),
  );
  if (!settings) return message(c, "Not saved", "Choose one of the values offered.", 422);
  const { max_writes_day } = await loadSettings(c.env.DB);
  const account = c.get("account");
  if (!(await setFocus(c.env.DB, account, settings, max_writes_day))) {
    return message(c, "Not saved", "You have reached the day’s limit of changes. Try again tomorrow.", 429);
  }
  try {
    // A write without a client id counts as another device (spec 8.2).
    await notePresence(c.env.DB, account, "");
  } catch (error) {
    logError(error);
  }
  return redirect("/account#focus");
});

accountPages.post("/key", signedIn("active"), async (c) => {
  const { session, owner } = c.get("session");
  const key = newAccountKey();
  const version = await replaceKey(c.env.DB, c.get("account"), session.version, await hashSecret(key));
  if (version === null) return message(c, "No new key", "You were signed out meanwhile. Sign in again.", 409);
  // This browser stays signed in, as of the same sign-in.
  const cookie = await sessionCookie(c.env.SESSION_SECRET, owner.id, version, session.signedInAt);
  return keyPage(c, key, cookie, ["/account", "I saved it, continue"]);
});

accountPages.post("/signout", signedIn("active"), async (c) => {
  await endSessions(c.env.DB, c.get("account"));
  return redirect("/signin", CLEARED_COOKIE);
});

accountPages.post("/delete", signedIn("active", "suspended"), async (c) => {
  const typed = (await formOf(c)).get("confirm")?.trim().toLowerCase();
  if (typed !== "delete") return message(c, "Not deleted", "Type the word delete to delete your account.", 422);
  await requestDelete(c.env.DB, c.get("account"));
  return redirect("/account");
});

accountPages.post("/delete/cancel", signedIn("deleting"), async (c) => {
  if (!(await cancelDelete(c.env.DB, c.get("account")))) {
    return message(c, "Not cancelled", "An administrator deleted this account.", 403);
  }
  return redirect("/account");
});
