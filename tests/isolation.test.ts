// tests/isolation.test.ts
// Two accounts try every route with each other's ids: nothing crosses (design 8.4).

import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { app } from "../src/app";
import { newAccount, type Listed, type Read } from "./helpers";

type User = Awaited<ReturnType<typeof newAccount>>;

const SECRET = "only for alice";

/** Everything stored for an account that another could change. */
async function snapshot(user: User) {
  const tables = ["notes", "backups", "presence"];
  const rows = await Promise.all(
    tables.map(async (table) =>
      (await env.DB.prepare(`SELECT * FROM ${table} WHERE account_id = ?1`).bind(user.id).all()).results,
    ),
  );
  const account = await env.DB.prepare("SELECT writes_today FROM accounts WHERE id = ?1").bind(user.id).first();
  return { rows, account };
}

/** Alice, with a live note "shared", a deleted one "gone", backups and a colour; and Bob. */
async function twoAccounts() {
  const alice = await newAccount();
  const bob = await newAccount();
  await alice.save("shared", `${SECRET} 1`);
  await alice.save("shared", `${SECRET} 2`, 0);
  await alice.paint("shared", "red");
  await alice.save("gone", SECRET);
  await alice.remove("gone");
  await alice.list({ headers: { "X-Client": "alice-laptop", "X-Active": "1" } });
  return { alice, bob };
}

/** One case for each route. A route without one fails the test below. */
const CASES: Record<string, (alice: User, bob: User) => Promise<void>> = {
  async "GET /health"(_, bob) {
    const reply = await bob.call("GET", "/health");
    expect(await reply.json()).toEqual({ ok: true });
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
});
