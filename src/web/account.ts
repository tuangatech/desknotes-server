// src/web/account.ts
// The account page and its forms (spec 9.2). What destroys something asks first: a <details> to open
// before the button, which needs no script.

import { Hono, type Context } from "hono";
import { html } from "hono/html";
import { CLEARED_COOKIE, sessionCookie } from "../auth/session";
import { hashSecret, newAccountKey, newToken } from "../auth/token";
import { cancelDelete, DELETE_DAYS, endSessions, replaceKey, requestDelete, type Account } from "../db/accounts";
import { loadSettings } from "../db/settings";
import { addToken, listComputers, revokeToken, type ComputerRow } from "../db/tokens";
import { storageUsed, type Usage } from "../db/usage";
import type { AppEnv } from "../http/env";
import { MAX_TOKENS, MB, type Settings } from "../settings";
import { formOf, signedIn } from "./guard";
import { message, page, redirect, size, time, type Html } from "./page";
import { keyPage } from "./public";

const NAME_CHARS = 32;
const TOKEN_ID = /^[a-z0-9-]{1,36}$/;
const SYSTEMS: Record<string, string> = { windows: "Windows", mac: "Mac" };

/** A button that shows its consequence before it can be pressed. */
function confirmed(label: string, action: string, warning: string, yes: string): Html {
  return html`<details>
<summary>${label}</summary>
<form method="post" action="${action}">
<p>${warning}</p>
<button>${yes}</button>
</form>
</details>`;
}

const signOutForm = html`<form method="post" action="/logout"><button>Sign out</button></form>`;

/** The computers with a token, and the form for one more. */
function computersSection(computers: ComputerRow[]): Html {
  const rows = computers.map(
    (computer) => html`<li>
<strong>${computer.name}</strong><br>
${computer.system ? (SYSTEMS[computer.system] ?? computer.system) : "Not used yet"}${
      computer.app_version ? ` · app ${computer.app_version}` : ""
    }${computer.last_used_at ? html` · last used ${time(computer.last_used_at)}` : ""}
${confirmed("Revoke", `/account/tokens/${computer.id}/revoke`, "This computer stops syncing.", "Yes, revoke")}
</li>`,
  );
  return html`<h2>Computers</h2>
${rows.length > 0 ? html`<ul class="computers">${rows}</ul>` : html`<p>No computer has a token yet.</p>`}
${
  computers.length < MAX_TOKENS
    ? html`<form method="post" action="/account/tokens">
<label>Name of the computer <input name="name" maxlength="${NAME_CHARS}" placeholder="Work laptop" required></label>
<button>Make a token</button>
</form>`
    : html`<p>You have ${MAX_TOKENS} tokens, the most there can be. Revoke one to make another.</p>`
}`;
}

/** What the account takes up, against its limits. */
function storageSection(usage: Usage, settings: Settings): Html {
  return html`<h2>Storage used</h2>
<ul>
<li>Notes: ${usage.notes} of ${settings.max_notes}</li>
<li>Text of notes, deleted ones included: ${size(usage.noteBytes)} of ${size(settings.note_storage_mb * MB)}</li>
<li>Backups: ${size(usage.backupBytes)} of ${size(settings.backup_storage_mb * MB)}</li>
</ul>
<p>Old backups are removed automatically.</p>`;
}

const dataSection = html`<h2>Your data</h2>
<p>One JSON file with your account, every note and every backup, as readable text.</p>
<button id="download" type="button" disabled>Download my data</button>
<p id="download-status" role="status"></p>
<noscript><p>Downloading needs JavaScript.</p></noscript>`;

const deleteSection = html`<h2>Delete account</h2>
<p>Computers stop syncing at once. Your notes, backups and tokens are removed ${DELETE_DAYS} days later, and every
copy is gone within 3 weeks. Until the removal you can sign in and cancel.</p>
<form method="post" action="/account/delete">
<label>Type <strong>delete</strong> to confirm <input name="confirm" autocomplete="off" autocapitalize="off" required></label>
<button>Delete account</button>
</form>`;

/** The page for a user whose account is on its way out: cancel or sign out only. */
function deletingPage(owner: Account) {
  const own = owner.deleted_by === "user";
  return page(
    "Your account",
    html`<p>${owner.email}</p>
<p class="error">${own ? "You asked for this account to be deleted." : "An administrator deleted this account."}
${owner.delete_after ? html`It will be removed after ${time(owner.delete_after)}.` : ""}</p>
${own ? html`<form method="post" action="/account/delete/cancel"><button>Cancel the deletion</button></form>` : ""}
${signOutForm}`,
    { script: "/account.js" },
  );
}

/** The account page, as much of it as the account's state allows. */
async function accountPage(c: Context<AppEnv>) {
  const { owner } = c.get("session");
  if (owner.status === "deleting") return deletingPage(owner);

  if (owner.status === "suspended") {
    return page(
      "Your account",
      html`<p>${owner.email}</p>
<p class="error">This account is suspended. You can download your data or delete the account.</p>
${dataSection}
${deleteSection}
<h2>Sign-in</h2>
${signOutForm}`,
      { script: "/account.js" },
    );
  }

  const account = c.get("account");
  const [computers, usage, settings] = await Promise.all([
    listComputers(c.env.DB, account),
    storageUsed(c.env.DB, account),
    loadSettings(c.env.DB),
  ]);
  return page(
    "Your account",
    html`<p>${owner.email}</p>
${
  owner.key_replaced_at
    ? html`<p>Your account key was last replaced by a one-time link on ${time(owner.key_replaced_at)}.</p>`
    : ""
}
${computersSection(computers)}
${storageSection(usage, settings)}
${dataSection}
<h2>Sign-in</h2>
${signOutForm}
${confirmed(
  "New account key",
  "/account/key",
  "The old key stops working and other browsers are signed out. Computers keep syncing.",
  "Yes, make a new key",
)}
${confirmed(
  "Sign out everywhere",
  "/account/signout",
  "Every browser is signed out, this one too. Computers keep syncing.",
  "Yes, sign out everywhere",
)}
${deleteSection}`,
    { script: "/account.js" },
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
  if (!name) return message("No token made", `Give the computer a name of 1 to ${NAME_CHARS} characters.`, 422);
  const token = newToken();
  const made = await addToken(
    c.env.DB,
    c.get("account"),
    { id: crypto.randomUUID(), hash: await hashSecret(token), name },
    MAX_TOKENS,
  );
  if (!made) return message("No token made", `You have ${MAX_TOKENS} tokens already. Revoke one first.`, 409);
  return page(
    "Your token",
    html`<p>Paste it into DeskNotes on <strong>${name}</strong>. It is shown this once.</p>
<p class="secret"><code>${token}</code></p>
<p><a href="/account">Back to your account</a></p>`,
  );
});

accountPages.post("/tokens/:id/revoke", signedIn("active"), async (c) => {
  const id = c.req.param("id");
  if (!TOKEN_ID.test(id) || !(await revokeToken(c.env.DB, c.get("account"), id))) {
    return message("Not found", "There is no such token.", 404);
  }
  return redirect("/account");
});

accountPages.post("/key", signedIn("active"), async (c) => {
  const { session, owner } = c.get("session");
  const key = newAccountKey();
  const version = await replaceKey(c.env.DB, c.get("account"), session.version, await hashSecret(key));
  if (version === null) return message("No new key", "You were signed out meanwhile. Sign in again.", 409);
  // This browser stays signed in, as of the same sign-in.
  return keyPage(key, await sessionCookie(c.env.SESSION_SECRET, owner.id, version, session.signedInAt));
});

accountPages.post("/signout", signedIn("active"), async (c) => {
  await endSessions(c.env.DB, c.get("account"));
  return redirect("/signin", CLEARED_COOKIE);
});

accountPages.post("/delete", signedIn("active", "suspended"), async (c) => {
  const typed = (await formOf(c)).get("confirm")?.trim().toLowerCase();
  if (typed !== "delete") return message("Not deleted", "Type the word delete to delete your account.", 422);
  await requestDelete(c.env.DB, c.get("account"));
  return redirect("/account");
});

accountPages.post("/delete/cancel", signedIn("deleting"), async (c) => {
  if (!(await cancelDelete(c.env.DB, c.get("account")))) {
    return message("Not cancelled", "An administrator deleted this account.", 403);
  }
  return redirect("/account");
});
