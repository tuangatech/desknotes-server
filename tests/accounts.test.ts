// tests/accounts.test.ts
// Invitations, signing in, the account page and the account's states (spec 4).

import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import { hashSecret } from "../src/auth/token";
import {
  accountRow,
  browse,
  cookieOf,
  invite,
  newAccount,
  newAccountKey,
  ORIGIN,
  resetSettings,
  send,
  setSetting,
  setState,
} from "./helpers";

afterEach(() => vi.restoreAllMocks());

/** A form sent without a session. */
const submit = (path: string, form: Record<string, string>) =>
  send("POST", path, { form, headers: { Origin: ORIGIN } });

const keyIn = (page: string) => /<code>(dnk_[A-Za-z0-9_-]{43})<\/code>/.exec(page)?.[1];
const tokenIn = (page: string) => /<code>(dn_[A-Za-z0-9_-]{43})<\/code>/.exec(page)?.[1];

/** Accepts a link, and returns the reply, the key shown and the browser's cookie. */
async function accept(code: string) {
  const reply = await submit("/invite", { code });
  const page = await reply.text();
  return { reply, page, key: keyIn(page), cookie: cookieOf(reply) };
}

const noteUids = async (id: string) =>
  (await env.DB.prepare("SELECT uid FROM notes WHERE account_id = ?1").bind(id).all<{ uid: string }>()).results.map(
    (row) => row.uid,
  );

describe("an invitation", () => {
  it("makes an invited account, with no note and no key", async () => {
    const made = await invite("  New.Person@Example.com ");
    expect(made).toMatchObject({ email: "new.person@example.com", status: "invited" });
    expect(await accountRow(made.accountId!)).toMatchObject({
      email: "new.person@example.com",
      status: "invited",
      key_hash: null,
      terms_accepted_at: null,
    });
    expect(await noteUids(made.accountId!)).toEqual([]);
    const stored = await env.DB.prepare("SELECT * FROM invites").all();
    expect(JSON.stringify(stored.results)).not.toContain(made.code);
  });

  it("is not used up by opening it", async () => {
    const { code } = await invite();
    const reply = await send("GET", "/invite");
    expect(reply.status).toBe(200);
    expect(await reply.text()).toContain('<script src="/invite.js"');
    expect((await accept(code)).reply.status).toBe(200);
  });

  it("on Accept makes the account active with its main note, and signs the browser in", async () => {
    const made = await invite();
    const { reply, key, cookie } = await accept(made.code);
    expect(reply.status).toBe(200);
    expect(key).toBeDefined();
    expect(reply.headers.get("Set-Cookie")).toMatch(
      /^__Host-session=[^;]+; Max-Age=2592000; Path=\/; HttpOnly; Secure; SameSite=Lax$/,
    );
    expect(await accountRow(made.accountId!)).toMatchObject({
      status: "active",
      key_hash: await hashSecret(key!),
      terms_accepted_at: expect.any(String),
      key_replaced_at: null,
    });
    expect(await noteUids(made.accountId!)).toEqual(["main"]);
    const account = await browse(cookie, "GET", "/account");
    expect(await account.text()).toContain(made.email);
    // The key is shown once: no other page has it, and only its hash is stored.
    expect(await (await browse(cookie, "GET", "/account")).text()).not.toContain(key);
    expect(JSON.stringify(await accountRow(made.accountId!))).not.toContain(key!.slice(4));
  });

  it("works once, also for two requests together", async () => {
    const { code, accountId } = await invite();
    const both = await Promise.all([accept(code), accept(code)]);
    expect(both.map((result) => result.reply.status).sort()).toEqual([200, 400]);
    const winner = both.find((result) => result.reply.status === 200)!;
    expect((await accountRow(accountId!))!["key_hash"]).toBe(await hashSecret(winner.key!));

    const again = await accept(code);
    expect(again.reply.status).toBe(400);
    expect(again.page).toContain("used, replaced or has expired");
    expect(again.reply.headers.get("Set-Cookie")).toBeNull();
  });

  it("stops working after 7 days", async () => {
    const { code, accountId } = await invite();
    const expiry = await env.DB.prepare(
      "SELECT expires_at > datetime('now', '+6 days') AS later, expires_at <= datetime('now', '+7 days') AS by FROM invites WHERE account_id = ?1",
    )
      .bind(accountId)
      .first();
    expect(expiry).toEqual({ later: 1, by: 1 });
    await env.DB.prepare("UPDATE invites SET expires_at = datetime('now', '-1 second') WHERE account_id = ?1")
      .bind(accountId)
      .run();
    expect((await accept(code)).reply.status).toBe(400);
    expect((await accountRow(accountId!))!["status"]).toBe("invited");
    expect(await noteUids(accountId!)).toEqual([]);
  });

  it("is replaced by a newer one for the same address", async () => {
    const first = await invite("twice@example.com");
    const second = await invite("Twice@example.com");
    expect(second.accountId).toBe(first.accountId);
    expect((await accept(first.code)).reply.status).toBe(400);
    expect((await accept(second.code)).reply.status).toBe(200);
  });

  it("is not made over max_accounts, though a new link still is", async () => {
    const existing = await invite("within@example.com");
    const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM accounts").first<number>("n");
    await setSetting("max_accounts", count!);
    try {
      expect(await invite("over@example.com")).toMatchObject({ accountId: null, status: null });
      expect(await invite(existing.email)).toMatchObject({ accountId: existing.accountId, status: "invited" });
    } finally {
      await resetSettings();
    }
  });

  it("takes only plain addresses into its SQL", async () => {
    const { emailFrom } = await import("../scripts/invite-sql");
    for (const address of ["", "no-at", "a'b@example.com", "a@example.com'; DROP TABLE accounts; --", "a b@x.com"]) {
      expect(emailFrom(address)).toBeNull();
    }
  });

  it("is limited by IP address", async () => {
    const { code } = await invite();
    const limit = vi.fn(async (_: RateLimitOptions) => ({ success: false }));
    const reply = await send("POST", "/invite", {
      form: { code },
      headers: { Origin: ORIGIN, "CF-Connecting-IP": "203.0.113.9" },
      env: { LIMIT: { limit } },
    });
    expect(reply.status).toBe(429);
    expect(reply.headers.get("Retry-After")).toBe("60");
    expect(limit.mock.calls[0]![0]).toEqual({ key: "ip:203.0.113.9" });
    expect((await accept(code)).reply.status).toBe(200);
  });
});

describe("a new link for a lost key", () => {
  it("replaces the key and signs out every browser; computers and state stay", async () => {
    const made = await invite();
    const first = await accept(made.code);
    const page = await (await browse(first.cookie, "POST", "/account/tokens", { form: { name: "laptop" } })).text();
    const token = tokenIn(page)!;

    const link = await invite(made.email);
    expect(link.status).toBe("active");
    const second = await accept(link.code);
    expect(second.key).not.toBe(first.key);
    expect((await submit("/signin", { key: first.key! })).status).toBe(401);
    expect((await submit("/signin", { key: second.key! })).status).toBe(303);
    expect((await browse(first.cookie, "GET", "/account")).headers.get("Location")).toBe("/signin");
    expect((await send("GET", "/api/v1/notes", { token })).status).toBe(200);
    expect((await accountRow(made.accountId!))!["key_replaced_at"]).not.toBeNull();
    expect(await (await browse(second.cookie, "GET", "/account")).text()).toContain("replaced by a one-time link");
    expect(await noteUids(made.accountId!)).toEqual(["main"]);
  });

  it("leaves a suspended account suspended", async () => {
    const made = await invite();
    await accept(made.code);
    await setState(made.accountId!, "suspended");
    await accept((await invite(made.email)).code);
    expect((await accountRow(made.accountId!))!["status"]).toBe("suspended");
  });
});

describe("signing in", () => {
  it("takes the account key, with spaces around it", async () => {
    const made = await invite();
    const { key } = await accept(made.code);
    const reply = await submit("/signin", { key: `  ${key}\n` });
    expect(reply.status).toBe(303);
    expect(reply.headers.get("Location")).toBe("/account");
    expect((await browse(cookieOf(reply), "GET", "/account")).status).toBe(200);
  });

  it("refuses a wrong key, and a token in its place", async () => {
    const user = await newAccount();
    for (const key of [newAccountKey(), user.token, "", "dnk_short"]) {
      const reply = await submit("/signin", { key });
      expect(reply.status).toBe(401);
      expect(reply.headers.get("Set-Cookie")).toBeNull();
      const page = await reply.text();
      expect(page).toContain("That key was not accepted.");
      if (key) expect(page).not.toContain(key);
    }
  });

  it("gives no way into the API with the key as a token", async () => {
    const { key } = await accept((await invite()).code);
    const reply = await send("GET", "/api/v1/notes", { headers: { Authorization: `Bearer ${key}` } });
    expect(reply.status).toBe(401);
  });

  it("is limited by IP address, and so is signing out", async () => {
    const limit = vi.fn(async (_: RateLimitOptions) => ({ success: false }));
    const headers = { Origin: ORIGIN, "CF-Connecting-IP": "203.0.113.9" };
    for (const path of ["/signin", "/logout"]) {
      const reply = await send("POST", path, { form: { key: newAccountKey() }, headers, env: { LIMIT: { limit } } });
      expect(reply.status).toBe(429);
    }
    expect(limit.mock.calls.map(([options]) => options.key)).toEqual(["ip:203.0.113.9", "ip:203.0.113.9"]);
  });

  it("goes to the account page when already signed in", async () => {
    const user = await newAccount();
    expect((await user.web("GET", "/signin")).headers.get("Location")).toBe("/account");
    expect((await send("GET", "/signin")).status).toBe(200);
  });

  it("out removes the cookie", async () => {
    const reply = await (await newAccount()).web("POST", "/logout");
    expect(reply.headers.get("Location")).toBe("/signin");
    expect(reply.headers.get("Set-Cookie")).toMatch(/^__Host-session=; Max-Age=0;/);
  });

  it("is needed for every account page and form", async () => {
    for (const [method, path] of [
      ["GET", "/account"],
      ["POST", "/account/tokens"],
      ["POST", "/account/tokens/x/revoke"],
      ["POST", "/account/key"],
      ["POST", "/account/signout"],
      ["POST", "/account/delete"],
      ["POST", "/account/delete/cancel"],
    ] as const) {
      const reply = await send(method, path, { headers: { Origin: ORIGIN } });
      expect(reply.status).toBe(303);
      expect(reply.headers.get("Location")).toBe("/signin");
    }
  });
});

describe("computer tokens", () => {
  it("are made with a name, shown once and work", async () => {
    const user = await newAccount();
    const reply = await user.web("POST", "/account/tokens", { form: { name: "  Máy  ở nhà \n" } });
    expect(reply.status).toBe(200);
    const token = tokenIn(await reply.text())!;
    expect((await send("GET", "/api/v1/notes", { token })).status).toBe(200);
    const page = await (await user.web("GET", "/account")).text();
    expect(page).toContain("Máy ở nhà");
    expect(page).not.toContain(token);
    const stored = await env.DB.prepare("SELECT * FROM tokens WHERE account_id = ?1").bind(user.id).all();
    expect(JSON.stringify(stored.results)).not.toContain(token.slice(3));
  });

  it("need a name of 1 to 32 characters", async () => {
    const user = await newAccount();
    for (const name of ["", "   ", "x".repeat(33)]) {
      expect((await user.web("POST", "/account/tokens", { form: { name } })).status).toBe(422);
    }
    expect((await user.web("POST", "/account/tokens", { form: { name: "😀".repeat(32) } })).status).toBe(200);
  });

  it("are at most 10, also when asked for together", async () => {
    const user = await newAccount();
    const replies = await Promise.all(
      Array.from({ length: 12 }, (_, i) => user.web("POST", "/account/tokens", { form: { name: `pc ${i}` } })),
    );
    expect(replies.filter((reply) => reply.status === 200)).toHaveLength(9);
    expect(replies.filter((reply) => reply.status === 409)).toHaveLength(3);
    const page = await (await user.web("GET", "/account")).text();
    expect(page).toContain("You have 10 tokens");
    expect(page).not.toContain('action="/account/tokens"');
  });

  it("show their system, version and last use", async () => {
    const user = await newAccount();
    await user.list({ headers: { "User-Agent": "DeskNotesCommunity/1.4.0 (mac)" } });
    const page = await (await user.web("GET", "/account")).text();
    expect(page).toContain("Mac · app 1.4.0 · last used <time datetime=");
  });

  it("stop working when revoked", async () => {
    const user = await newAccount();
    const id = await env.DB.prepare("SELECT id FROM tokens WHERE account_id = ?1").bind(user.id).first<string>("id");
    const reply = await user.web("POST", `/account/tokens/${id}/revoke`);
    expect(reply.headers.get("Location")).toBe("/account");
    expect((await user.list()).status).toBe(401);
    expect((await user.web("POST", `/account/tokens/${id}/revoke`)).status).toBe(404);
  });
});

describe("a new account key and signing out everywhere", () => {
  it("a new key is shown once, keeps this browser and ends the others", async () => {
    const made = await invite();
    const first = await accept(made.code);
    const other = cookieOf(await submit("/signin", { key: first.key! }));

    const reply = await browse(first.cookie, "POST", "/account/key");
    const key = keyIn(await reply.text())!;
    expect(key).not.toBe(first.key);
    expect((await browse(cookieOf(reply), "GET", "/account")).status).toBe(200);
    for (const old of [first.cookie, other]) expect((await browse(old, "GET", "/account")).status).toBe(303);
    expect((await submit("/signin", { key: first.key! })).status).toBe(401);
    expect((await submit("/signin", { key })).status).toBe(303);
    // It was not a link that replaced it.
    expect((await accountRow(made.accountId!))!["key_replaced_at"]).toBeNull();
  });

  it("ends every browser, and no computer", async () => {
    const user = await newAccount();
    const reply = await user.web("POST", "/account/signout");
    expect(reply.headers.get("Location")).toBe("/signin");
    expect(reply.headers.get("Set-Cookie")).toMatch(/Max-Age=0/);
    expect((await user.web("GET", "/account")).status).toBe(303);
    expect((await user.web("GET", "/api/v1/notes")).status).toBe(401);
    expect((await user.list()).status).toBe(200);
  });
});

describe("the account page", () => {
  it("shows the storage used", async () => {
    const user = await newAccount();
    await user.save("a", "x".repeat(3000));
    await user.save("a", "y");
    const page = await (await user.web("GET", "/account")).text();
    expect(page).toContain("Notes: 2 of 7");
    expect(page).toMatch(/Text of notes, deleted ones included: 1 KB of 2 MB/);
    expect(page).toMatch(/Backups: 4 KB of 5 MB/);
  });

  it("escapes what it shows", async () => {
    const user = await newAccount();
    await env.DB.prepare("UPDATE accounts SET email = ?2 WHERE id = ?1")
      .bind(user.id, '"><b>@example.com')
      .run();
    await user.web("POST", "/account/tokens", { form: { name: "<script>alert(1)</script>" } });
    const page = await (await user.web("GET", "/account")).text();
    expect(page).not.toContain("<script>alert");
    expect(page).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(page).not.toContain("<b>@");
  });

  it("has no inline script or style", async () => {
    const page = await (await (await newAccount()).web("GET", "/account")).text();
    expect(page).not.toMatch(/<script(?![^>]*\ssrc=)|<style|\sstyle=|\son[a-z]+=/i);
  });
});

describe("a suspended account", () => {
  async function suspended() {
    const user = await newAccount();
    await setState(user.id, "suspended");
    return user;
  }

  it("is offered export and delete only", async () => {
    const user = await suspended();
    const page = await (await user.web("GET", "/account")).text();
    expect(page).toContain("suspended");
    expect(page).toContain('id="download"');
    expect(page).toContain('action="/account/delete"');
    expect(page).not.toContain("/account/tokens");
    expect(page).not.toContain('action="/account/key"');
    for (const path of ["/account/tokens", "/account/tokens/x/revoke", "/account/key", "/account/signout"]) {
      expect((await user.web("POST", path, { form: { name: "x" } })).status).toBe(403);
    }
    expect((await user.web("GET", "/account/export")).status).toBe(200);
    expect((await user.web("GET", "/api/v1/notes")).status).toBe(401);
  });

  it("stays suspended after deleting and cancelling", async () => {
    const user = await suspended();
    expect((await user.web("POST", "/account/delete", { form: { confirm: "delete" } })).status).toBe(303);
    expect((await accountRow(user.id))!["status"]).toBe("deleting");
    expect((await user.web("POST", "/account/delete/cancel")).status).toBe(303);
    expect(await accountRow(user.id)).toMatchObject({ status: "suspended", delete_after: null, deleted_by: null });
  });

  it("can still sign in", async () => {
    const made = await invite();
    const { key } = await accept(made.code);
    await setState(made.accountId!, "suspended");
    expect((await submit("/signin", { key: key! })).status).toBe(303);
  });
});

describe("deleting an account", () => {
  const remove = (user: Awaited<ReturnType<typeof newAccount>>, confirm: string) =>
    user.web("POST", "/account/delete", { form: { confirm } });

  it("needs the word delete", async () => {
    const user = await newAccount();
    for (const typed of ["", "yes", "delete it"]) expect((await remove(user, typed)).status).toBe(422);
    expect((await accountRow(user.id))!["status"]).toBe("active");
    expect((await remove(user, " Delete ")).status).toBe(303);
  });

  it("sets the date 14 days on, stops computers and keeps the data", async () => {
    const user = await newAccount();
    await user.save("a", "kept");
    await remove(user, "delete");
    const row = await env.DB.prepare(
      `SELECT status, deleted_by,
              delete_after > datetime('now', '+13 days') AS later, delete_after <= datetime('now', '+14 days') AS by
         FROM accounts WHERE id = ?1`,
    )
      .bind(user.id)
      .first();
    expect(row).toEqual({ status: "deleting", deleted_by: "user", later: 1, by: 1 });
    expect((await user.list()).status).toBe(401);
    expect(await user.count()).toBe(2);
  });

  it("offers only cancel and sign out", async () => {
    const user = await newAccount();
    await remove(user, "delete");
    const page = await (await user.web("GET", "/account")).text();
    expect(page).toContain("You asked for this account to be deleted.");
    expect(page).toContain('action="/account/delete/cancel"');
    expect(page).toContain('action="/logout"');
    expect(page).not.toContain('id="download"');
    for (const path of ["/account/tokens", "/account/key", "/account/signout", "/account/delete"]) {
      expect((await user.web("POST", path, { form: { name: "x", confirm: "delete" } })).status).toBe(403);
    }
    for (const path of ["/account/export", "/account/export/notes/main", "/account/export/notes/main/backups"]) {
      expect((await user.web("GET", path)).status).toBe(403);
    }
  });

  it("can be cancelled by the user, and then everything works again", async () => {
    const user = await newAccount();
    await remove(user, "delete");
    expect((await user.web("POST", "/account/delete/cancel")).headers.get("Location")).toBe("/account");
    expect(await accountRow(user.id)).toMatchObject({ status: "active", delete_after: null, deleted_by: null });
    expect((await user.list()).status).toBe(200);
  });

  it("by an admin cannot be cancelled", async () => {
    const user = await newAccount();
    await setState(user.id, "deleting", { deletedBy: "admin" });
    const page = await (await user.web("GET", "/account")).text();
    expect(page).toContain("An administrator deleted this account.");
    expect(page).not.toContain("/account/delete/cancel");
    expect((await user.web("POST", "/account/delete/cancel")).status).toBe(403);
    expect((await accountRow(user.id))!["status"]).toBe("deleting");
  });
});
