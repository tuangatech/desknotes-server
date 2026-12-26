// tests/isolation.test.ts
// Two accounts try every route with each other's ids: nothing crosses (design 8.4).

import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { app } from "../src/app";
import { accountRow, browse, cookieOf, invite, newAccount, newAccountKey, send, setState, type Listed, type Read } from "./helpers";
import { hashSecret } from "../src/auth/token";

type User = Awaited<ReturnType<typeof newAccount>>;

const SECRET = "only for alice";

/** Everything stored for an account that another could change. */
async function snapshot(user: User) {
  const tables = ["notes", "backups", "presence", "tokens", "invites"];
  const rows = await Promise.all(
    tables.map(async (table) =>
      (await env.DB.prepare(`SELECT * FROM ${table} WHERE account_id = ?1`).bind(user.id).all()).results,
    ),
  );
  // Not when and where it was last seen: that is written by the account's own requests.
  const account = await env.DB.prepare(
    `SELECT writes_today, key_hash, status, session_version, suspended_at, delete_after, deleted_by,
            focus_minutes, focus_tasks, focus_chars
       FROM accounts WHERE id = ?1`,
  )
    .bind(user.id)
    .first();
  return { rows, account };
}

/** Alice, with a live note "shared", a deleted one "gone", backups, a colour and a pending link; and Bob. */
async function twoAccounts() {
  const alice = await newAccount();
  const bob = await newAccount();
  await alice.save("shared", `${SECRET} 1`);
  await alice.save("shared", `${SECRET} 2`, 0);
  await alice.paint("shared", "red");
  await alice.save("gone", SECRET);
  await alice.remove("gone");
  await alice.list({ headers: { "X-Client": "alice-laptop", "X-Active": "1" } });
  await invite(alice.email);
  await env.DB.prepare("UPDATE tokens SET name = 'alice-computer' WHERE account_id = ?1").bind(alice.id).run();
  return { alice, bob };
}

/** A public page shows a signed-in user nothing of another account. */
const publicPage = (path: string) => async (alice: User, bob: User) => {
  const reply = await bob.web("GET", path);
  expect(reply.status).toBe(200);
  const page = await reply.text();
  expect(page).not.toContain(alice.email);
  expect(page).not.toContain(alice.id);
};

/** A user who is not an admin gets the reply of a path that does not exist. */
const noAdmin = (method: "GET" | "POST", path: (id: string) => string) => async (alice: User, bob: User) => {
  const form = { email: alice.email, max_notes: "1" };
  const reply = await bob.web(method, path(alice.id), method === "POST" ? { form } : {});
  const unknown = await bob.web(method, "/admin-that-is-not-there");
  expect(reply.status).toBe(404);
  expect(await reply.text()).toBe(await unknown.text());
  expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM admin_log").first<number>("n")).toBe(0);
  expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM settings").first<number>("n")).toBe(0);
};

/** One case for each route. A route without one fails the test below. */
const CASES: Record<string, (alice: User, bob: User) => Promise<void>> = {
  async "GET /health"(_, bob) {
    const reply = await bob.call("GET", "/health");
    expect(await reply.json()).toEqual({ ok: true });
  },

  async "PUT /api/v1/focus"(alice, bob) {
    const settings = { minutes: 10, chars: 50 };
    const reply = await bob.call("PUT", "/api/v1/focus", { json: { ...settings, account_id: alice.id } });
    expect(await reply.json()).toEqual(settings);
  },

  async "GET /api/v1/notes"(_, bob) {
    const reply = await bob.list({ headers: { "X-Client": "bob-laptop" } });
    const listed = await reply.json<Listed>();
    expect(listed.account).toBe(bob.id);
    expect(listed.notes.map((note) => note.uid)).toEqual(["main"]);
    // Alice being in use does not hurry Bob up.
    expect(reply.headers.get("X-Poll-Seconds")).toBe("300");
  },

  async "GET /api/v1/notes/:uid"(_, bob) {
    for (const uid of ["shared", "gone"]) {
      const reply = await bob.read(uid, { headers: { "If-None-Match": '"2"' } });
      expect(reply.status).toBe(404);
      expect(await reply.json()).toEqual({ error: "no such note" });
    }
    expect(await bob.content("main")).toBe("");
  },

  async "PUT /api/v1/notes/:uid"(alice, bob) {
    for (const uid of ["shared", "gone", "main"]) {
      const reply = await bob.put(uid, "bob's text", uid === "main" ? 1 : 0, { account_id: alice.id });
      expect(await reply.json()).toMatchObject({ conflict: false, backup_id: null });
      expect((await (await bob.read(uid)).json<Read>()).content).toBe("bob's text");
      expect(await bob.backups(uid)).toEqual([]);
    }
  },

  async "PATCH /api/v1/notes/:uid"(_, bob) {
    for (const uid of ["shared", "gone"]) expect((await bob.paint(uid, "blue")).status).toBe(404);
  },

  async "DELETE /api/v1/notes/:uid"(_, bob) {
    for (const uid of ["shared", "gone"]) expect((await bob.remove(uid)).status).toBe(200);
    expect(await bob.count()).toBe(1);
  },

  async "GET /invite"(alice, bob) {
    const page = await (await bob.web("GET", "/invite")).text();
    expect(page).not.toContain(alice.email);
  },

  async "POST /invite"(alice, bob) {
    for (const code of [alice.id, alice.token.slice(3), "x".repeat(43)]) {
      const reply = await bob.web("POST", "/invite", { form: { code, account: alice.id } });
      expect(reply.status).toBe(400);
      expect(reply.headers.get("Set-Cookie")).toBeNull();
    }
  },

  async "GET /signin"(_, bob) {
    const reply = await bob.web("GET", "/signin");
    expect(reply.headers.get("Location")).toBe("/notes");
  },

  async "POST /signin"(alice, bob) {
    const key = newAccountKey();
    await env.DB.prepare("UPDATE accounts SET key_hash = ?2 WHERE id = ?1").bind(bob.id, await hashSecret(key)).run();
    const reply = await send("POST", "/signin", { form: { key, account: alice.id }, headers: { Origin: "https://example.com" } });
    const page = await (await browse(cookieOf(reply), "GET", "/account")).text();
    expect(page).toContain(bob.email);
    expect(page).not.toContain(alice.email);
  },

  async "GET /"(_, bob) {
    expect((await bob.web("GET", "/")).headers.get("Location")).toBe("/notes");
  },

  "GET /download": publicPage("/download"),
  "GET /guide": publicPage("/guide"),
  "GET /privacy": publicPage("/privacy"),
  "GET /terms": publicPage("/terms"),

  async "GET /notes"(alice, bob) {
    const page = await (await bob.web("GET", `/notes?account=${alice.id}`)).text();
    expect(page).toContain(bob.id);
    for (const hers of [alice.id, alice.email, SECRET, "shared", "alice-computer"]) expect(page).not.toContain(hers);
  },

  async "GET /notes/new"(_, bob) {
    expect((await bob.web("GET", "/notes/new")).headers.get("Location")).toMatch(/^\/notes\/[a-f0-9-]{36}$/);
  },

  async "GET /notes/:uid"(alice, bob) {
    for (const uid of ["shared", "gone", "main"]) {
      const page = await (await bob.web("GET", `/notes/${uid}?account=${alice.id}`)).text();
      expect(page).toContain(bob.id);
      expect(page).not.toContain(SECRET);
      expect(page).not.toContain(alice.id);
    }
  },

  async "POST /account/focus"(alice, bob) {
    const form = { minutes: "10", chars: "50", account: alice.id };
    expect((await bob.web("POST", "/account/focus", { form })).status).toBe(303);
  },

  "GET /admin": noAdmin("GET", () => "/admin"),
  "GET /admin/accounts": noAdmin("GET", () => "/admin/accounts"),
  "POST /admin/accounts/invite": noAdmin("POST", () => "/admin/accounts/invite"),
  "GET /admin/accounts/:id": noAdmin("GET", (id) => `/admin/accounts/${id}`),
  "POST /admin/accounts/:id/link": noAdmin("POST", (id) => `/admin/accounts/${id}/link`),
  "POST /admin/accounts/:id/suspend": noAdmin("POST", (id) => `/admin/accounts/${id}/suspend`),
  "POST /admin/accounts/:id/reactivate": noAdmin("POST", (id) => `/admin/accounts/${id}/reactivate`),
  "POST /admin/accounts/:id/revoke": noAdmin("POST", (id) => `/admin/accounts/${id}/revoke`),
  "POST /admin/accounts/:id/delete": noAdmin("POST", (id) => `/admin/accounts/${id}/delete`),
  "GET /admin/settings": noAdmin("GET", () => "/admin/settings"),
  "POST /admin/settings": noAdmin("POST", () => "/admin/settings"),
  "GET /admin/log": noAdmin("GET", () => "/admin/log"),
  "GET /admin/usage": noAdmin("GET", () => "/admin/usage"),
  "GET /admin/usage.csv": noAdmin("GET", () => "/admin/usage.csv"),

  async "POST /logout"(alice, bob) {
    expect((await bob.web("POST", "/logout")).status).toBe(303);
    expect((await alice.web("GET", "/account")).status).toBe(200);
  },

  async "GET /account"(alice, bob) {
    const page = await (await bob.web("GET", `/account?account=${alice.id}`)).text();
    expect(page).toContain(bob.email);
    expect(page).not.toContain(alice.email);
    expect(page).not.toContain("alice-computer");
    expect(page).toMatch(/Notes<\/span> <span class="soft">1 of 7/);
  },

  async "POST /account/tokens"(alice, bob) {
    const reply = await bob.web("POST", "/account/tokens", { form: { name: "laptop", account_id: alice.id } });
    expect(reply.status).toBe(200);
  },

  async "POST /account/tokens/:id/revoke"(alice, bob) {
    const id = await env.DB.prepare("SELECT id FROM tokens WHERE account_id = ?1").bind(alice.id).first<string>("id");
    expect((await bob.web("POST", `/account/tokens/${id}/revoke`)).status).toBe(404);
    expect((await alice.list()).status).toBe(200);
  },

  async "POST /account/key"(alice, bob) {
    expect((await bob.web("POST", "/account/key", { form: { account: alice.id } })).status).toBe(200);
    expect((await alice.web("GET", "/account")).status).toBe(200);
  },

  async "POST /account/signout"(alice, bob) {
    expect((await bob.web("POST", "/account/signout", { form: { account: alice.id } })).status).toBe(303);
    expect((await alice.web("GET", "/account")).status).toBe(200);
  },

  async "POST /account/delete"(alice, bob) {
    await bob.web("POST", "/account/delete", { form: { confirm: "delete", account: alice.id } });
    expect((await accountRow(bob.id))!["status"]).toBe("deleting");
  },

  async "POST /account/delete/cancel"(alice, bob) {
    await setState(bob.id, "deleting", { deletedBy: "user" });
    expect((await bob.web("POST", "/account/delete/cancel", { form: { account: alice.id } })).status).toBe(303);
    expect((await accountRow(bob.id))!["status"]).toBe("active");
  },

  async "GET /account/export"(alice, bob) {
    const reply = await bob.web("GET", `/account/export?account=${alice.id}`);
    const body = await reply.text();
    expect(reply.status).toBe(200);
    expect(body).toContain(bob.id);
    for (const hers of [alice.id, alice.email, "shared", "gone", "alice-laptop"]) expect(body).not.toContain(hers);
    // Her token does not open it, also not beside his cookie.
    const withToken = await bob.web("GET", "/account/export", { token: alice.token });
    expect(withToken.status).toBe(401);
  },

  async "GET /account/export/notes/:uid"(_, bob) {
    for (const uid of ["shared", "gone"]) {
      expect((await bob.web("GET", `/account/export/notes/${uid}`)).status).toBe(404);
    }
  },

  async "GET /account/export/notes/:uid/backups"(_, bob) {
    for (const uid of ["shared", "gone"]) {
      const reply = await bob.web("GET", `/account/export/notes/${uid}/backups?after=0`);
      expect(reply.status).toBe(404);
    }
  },
};

/** The routes the router has, without the middleware and the 405 fallbacks. */
const routes = [
  ...new Set(
    app.routes
      .filter((route) => route.method !== "ALL")
      .map((route) => `${route.method} ${route.path}`),
  ),
];

describe("isolation", () => {
  it("has a case for every route, and no case for a route that is not there", () => {
    expect(Object.keys(CASES).sort()).toEqual([...routes].sort());
  });

  it.each(routes)("%s", async (route) => {
    const { alice, bob } = await twoAccounts();
    const before = await snapshot(alice);
    await CASES[route]!(alice, bob);
    expect(await snapshot(alice)).toEqual(before);
  });

  it("counts writes for each account apart", async () => {
    const { alice, bob } = await twoAccounts();
    await env.DB.prepare("UPDATE accounts SET writes_today = 1000, writes_day = date('now') WHERE id = ?1")
      .bind(alice.id)
      .run();
    expect((await bob.put("a", "text")).status).toBe(200);
  });

  it("takes hostile strings as plain text", async () => {
    const { alice, bob } = await twoAccounts();
    const before = await snapshot(alice);
    const hostile = [`' OR 1=1 --`, `${alice.id}`, `../../${alice.id}/shared`, `"; DELETE FROM notes; --`];
    for (const value of hostile) {
      const path = `/api/v1/notes/${encodeURIComponent(value)}`;
      // The account id alone is a well-formed uid: it names a note of Bob's, and there is none.
      expect([404, 422]).toContain((await bob.call("GET", path)).status);
      await bob.put("x", value, 0, { device: value, kind: "note" });
      await bob.list({ headers: { "X-Client": value, "X-Active": "1", "If-None-Match": value } });
      await bob.paint("x", value);
      expect((await bob.call("GET", `/api/v1/notes?account=${encodeURIComponent(value)}`)).status).toBe(200);
    }
    expect(await snapshot(alice)).toEqual(before);
    expect((await bob.notes()).map((note) => note.uid).sort()).toEqual(["main", "x"]);
  });

  it("takes hostile strings in the web forms as plain text", async () => {
    const { alice, bob } = await twoAccounts();
    const before = await snapshot(alice);
    for (const value of [`' OR 1=1 --`, alice.id, `"; DELETE FROM tokens; --`, `dnk_' OR '1'='1`]) {
      const encoded = encodeURIComponent(value);
      expect((await bob.web("POST", "/signin", { form: { key: value } })).status).toBe(401);
      expect((await bob.web("POST", "/invite", { form: { code: value } })).status).toBe(400);
      expect([404, 422]).toContain((await bob.web("GET", `/account/export/notes/${encoded}`)).status);
      expect((await bob.web("GET", `/account/export/notes/main/backups?after=${encoded}`)).status).toBe(422);
      expect((await bob.web("POST", `/account/tokens/${encoded}/revoke`)).status).toBe(404);
      expect((await bob.web("POST", "/account/delete", { form: { confirm: value } })).status).toBe(422);
      // A name is stored as it is, unless it is too long.
      expect([200, 422]).toContain((await bob.web("POST", "/account/tokens", { form: { name: value } })).status);
    }
    expect(await snapshot(alice)).toEqual(before);
  });
});
