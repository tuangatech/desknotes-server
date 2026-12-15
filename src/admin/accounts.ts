// Finding and managing accounts (spec 10.2). Every change is logged, and none shows a note.

import { Hono, type Context } from "hono";
import { html } from "hono/html";
import { emailFrom } from "../auth/email";
import { hashSecret, newToken } from "../auth/token";
import type { Status } from "../db/accounts";
import {
  adminAccount,
  adminDelete,
  inviteByEmail,
  listAccounts,
  newLink,
  reactivate,
  revokeAllTokens,
  suspend,
  type AdminAccount,
  type Filter,
} from "../db/admin";
import { loadSettings } from "../db/settings";
import type { AppEnv } from "../http/env";
import { systemName } from "../web/account";
import { formOf } from "../web/guard";
import { message, redirect, size, time, type Html } from "../web/page";
import { adminPage, badge, STATE_LOOK, table } from "./view";

const STATES: Status[] = ["invited", "active", "suspended", "deleting"];

/** An invitation code, as scripts/invite.mjs makes one: 32 random bytes. */
const newCode = () => newToken().slice("dn_".length);

const place = ({ city, region, country }: AdminAccount) => [city, region, country].filter(Boolean).join(", ") || "—";

/** When the account last used the service: an invited one never has. */
const seen = (account: AdminAccount): Html | string => (account.terms_accepted_at ? time(account.last_seen_at) : "—");

const backToList: [string, string] = ["/admin/accounts", "Accounts"];

/** The one-time link, shown once. */
function linkPage(c: Context<AppEnv>, email: string, code: string, fresh: boolean) {
  const link = `${new URL(c.req.url).origin}/invite#${code}`;
  return adminPage(
    c,
    "Invitation link",
    "/admin/accounts",
    html`<section class="narrow card">
<h1>${fresh ? "Invitation link" : "New link"} for ${email}</h1>
<p class="soft">Send it from your own mail or chat. It works once, for 7 days, and is shown only now.</p>
<p class="secret"><code id="secret">${link}</code></p>
<button type="button" class="primary wide" data-copy="secret" hidden>Copy link</button>
<a class="button wide" href="/admin/accounts">Done</a>
</section>`,
  );
}

const option = (value: string, label: string, chosen: string) =>
  value === chosen ? html`<option value="${value}" selected>${label}</option>` : html`<option value="${value}">${label}</option>`;

export const accountRoutes = new Hono<AppEnv>();

accountRoutes.get("/", async (c) => {
  const filter: Filter = {
    search: (c.req.query("q") ?? "").trim().toLowerCase().slice(0, 100),
    status: STATES.find((one) => one === c.req.query("state")) ?? "",
    sort: c.req.query("sort") === "storage" ? "storage" : "seen",
  };
  const [accounts, { max_notes }] = await Promise.all([listAccounts(c.env.DB, filter), loadSettings(c.env.DB)]);

  return adminPage(
    c,
    "Accounts",
    "/admin/accounts",
    html`<h1 class="sr">Accounts</h1>
<section class="card"><form method="post" action="/admin/accounts/invite" class="inline invite">
<label>Invite someone <input type="email" name="email" placeholder="Email address" required></label>
<button class="primary">Make invitation link</button>
</form></section>
<form method="get" action="/admin/accounts" class="filters">
<input type="search" name="q" value="${filter.search}" placeholder="Search by email" aria-label="Search by email">
<select name="state" aria-label="State">${option("", "All states", filter.status)}${STATES.map((one) =>
      option(one, one, filter.status),
    )}</select>
<select name="sort" aria-label="Order">${option("seen", "Last seen first", filter.sort)}${option(
      "storage",
      "Most storage first",
      filter.sort,
    )}</select>
<button>Show</button>
<span class="soft small">${accounts.length} account${accounts.length === 1 ? "" : "s"}</span>
</form>
<section class="card">${table(
      ["Email", "Location", "Created", "Last seen", "State", "Notes", "Storage", "Computers"],
      accounts.map((account) => [
        html`<a href="/admin/accounts/${account.id}"><strong>${account.email}</strong></a>`,
        place(account),
        time(account.created_at),
        seen(account),
        badge(account.status, STATE_LOOK[account.status]),
        `${account.notes} of ${max_notes}`,
        size(account.bytes),
        account.computers,
      ]),
      [5, 6, 7],
    )}</section>`,
  );
});

accountRoutes.post("/invite", async (c) => {
  const email = emailFrom((await formOf(c)).get("email") ?? "");
  if (!email) return message(c, "No link made", "That is not an email address the server takes.", 422, backToList);
  const code = newCode();
  const fresh = await inviteByEmail(c.env.DB, c.get("session").owner.email, {
    accountId: crypto.randomUUID(),
    email,
    codeHash: await hashSecret(code),
  });
  return linkPage(c, email, code, fresh);
});

const noSuchAccount = (c: Context<AppEnv>) => message(c, "Not found", "There is no such account.", 404, backToList);

/** The account a path names, or null. */
const found = (c: Context<AppEnv>) => adminAccount(c.env.DB, c.req.param("id") ?? "");

/** An action: what it does, and a button that shows that before it can be pressed. */
function action(id: string, name: string, path: string, does: string, look = ""): Html {
  return html`<li class="action"><span><strong>${name}</strong><br><span class="soft small">${does}</span></span>
<details class="confirm"><summary class="${look}">${name}</summary>
<form method="post" action="/admin/accounts/${id}/${path}"><button class="${look || "primary"}">Yes, ${name.toLowerCase()}</button></form>
</details></li>`;
}

/** The actions that do something to an account in this state. */
function actionsFor(account: AdminAccount, own: boolean): Html[] {
  const { id, status, deleted_by, suspended_at } = account;
  const byAdmin = status === "deleting" && deleted_by === "admin";
  const actions = [action(id, "New link", "link", "For a lost key. Using it signs out every browser.")];
  if (!own && (status === "active" || (status === "deleting" && !suspended_at))) {
    actions.push(action(id, "Suspend", "suspend", "Stops sync. They can still download or delete."));
  }
  if (status === "suspended" || byAdmin || (status === "deleting" && suspended_at)) {
    actions.push(action(id, "Reactivate", "reactivate", byAdmin ? "Undoes the delete." : "Lifts the suspension."));
  }
  actions.push(action(id, "Revoke all tokens", "revoke", "Every computer is disconnected."));
  if (!own && !byAdmin) {
    actions.push(action(id, "Delete", "delete", "Removed by the next daily run. They cannot cancel it.", "danger"));
  }
  return actions;
}

accountRoutes.get("/:id", async (c) => {
  const result = await found(c);
  if (!result) return noSuchAccount(c);
  const { account, computers } = result;
  const { max_notes } = await loadSettings(c.env.DB);
  const facts: [string, Html | string][] = [
    ["Location", place(account)],
    ["Created", time(account.created_at)],
    ["Last seen", seen(account)],
    ["Notes", `${account.notes} of ${max_notes}`],
    ["Storage", size(account.bytes)],
    ["Key replaced by link", account.key_replaced_at ? time(account.key_replaced_at) : "never"],
  ];
  if (account.delete_after) facts.push(["Removed after", time(account.delete_after)]);

  return adminPage(
    c,
    account.email,
    "/admin/accounts",
    html`<p><a href="/admin/accounts">← Accounts</a></p>
<h1>${account.email} ${badge(account.status, STATE_LOOK[account.status])}</h1>
<section class="card"><dl class="grid three">${facts.map(
      ([name, value]) => html`<div><dt class="soft small">${name}</dt><dd>${value}</dd></div>`,
    )}</dl></section>
<section class="card">${
      computers.length > 0
        ? table(
            ["Computer", "System", "App", "Last used"],
            computers.map((computer) => [
              computer.name,
              systemName(computer.system),
              computer.app_version ?? "—",
              computer.last_used_at ? time(computer.last_used_at) : "never",
            ]),
          )
        : html`<p>No computer has a token.</p>`
    }</section>
<section class="card"><h2>Actions</h2>
<p class="soft small">Each asks first and is written to the log. Note text and titles are never shown to admins.</p>
<ul class="rows">${actionsFor(account, account.email === c.get("session").owner.email)}</ul></section>`,
  );
});

accountRoutes.post("/:id/link", async (c) => {
  const result = await found(c);
  if (!result) return noSuchAccount(c);
  const code = newCode();
  await newLink(c.env.DB, c.get("session").owner.email, result.account, await hashSecret(code));
  return linkPage(c, result.account.email, code, false);
});

/** The actions that change the account and lead back to it, and whether an admin may do them to their own. */
const CHANGES = [
  ["suspend", suspend, false],
  ["reactivate", reactivate, true],
  ["revoke", revokeAllTokens, true],
  ["delete", adminDelete, false],
] as const;

for (const [path, change, onOwn] of CHANGES) {
  accountRoutes.post(`/:id/${path}`, async (c) => {
    const result = await found(c);
    if (!result) return noSuchAccount(c);
    const admin = c.get("session").owner.email;
    // An admin does not shut themselves out.
    if (!onOwn && result.account.email === admin) {
      return message(c, "Not done", "This is your own account.", 403, backToList);
    }
    await change(c.env.DB, admin, result.account.id);
    return redirect(`/admin/accounts/${result.account.id}`);
  });
}
