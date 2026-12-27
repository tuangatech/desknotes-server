// tests/sessions.test.ts
// The session cookie, the API with it, the Origin check and the headers (design 4.1, 4.2 and 8.3).

import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import staticHeaders from "../public/_headers?raw";
import { cookieValue, newSessionId, nowSeconds, openSession, sealSession, SESSION_SECONDS } from "../src/auth/session";
import { SECURITY_HEADERS } from "../src/http/headers";
import { browse, cookieOf, newAccount, ORIGIN, send, signInAs } from "./helpers";

afterEach(() => vi.restoreAllMocks());

const DAY = 24 * 60 * 60;

const session = (account: string, more: Partial<{ id: string; version: number; signedInAt: number; expiresAt: number }> = {}) => ({
  account,
  id: newSessionId(),
  version: 1,
  signedInAt: nowSeconds(),
  expiresAt: nowSeconds() + SESSION_SECONDS,
  ...more,
});

const cookie = async (value: Parameters<typeof sealSession>[1], secret = env.SESSION_SECRET) =>
  `__Host-session=${await sealSession(secret, value)}`;

const lists = async (value: string) => (await browse(value, "GET", "/api/v1/notes")).status;

/** The session a reply's cookie holds. */
const sessionIn = (reply: Response) => openSession(env.SESSION_SECRET, cookieValue(cookieOf(reply))!);

describe("signing out", () => {
  const revoked = (id: string) =>
    env.DB.prepare("SELECT session_id, expires_at FROM revoked_sessions WHERE account_id = ?1")
      .bind(id)
      .all<{ session_id: string; expires_at: number }>();

  it("ends the sign-in on the server: a copy of the cookie stops working", async () => {
    const user = await newAccount();
    const copy = user.cookie;
    expect(await lists(copy)).toBe(200);
    expect((await user.web("POST", "/logout")).status).toBe(303);
    expect(await lists(copy)).toBe(401);
    expect((await browse(copy, "GET", "/notes")).headers.get("Location")).toMatch(/^\/signin/);
    const { results } = await revoked(user.id);
    expect(results).toHaveLength(1);
    expect(results[0]!.expires_at - nowSeconds()).toBeGreaterThan(SESSION_SECONDS - 5);
  });

  it("also ends a renewed cookie of the same sign-in, and a later sign-in works", async () => {
    const user = await newAccount();
    const signedInAt = nowSeconds() - 3 * DAY;
    const sessionId = newSessionId();
    const old = await signInAs(user.id, signedInAt, sessionId);
    const renewed = await signInAs(user.id, signedInAt, sessionId);
    expect(await lists(old)).toBe(200);
    await browse(old, "POST", "/logout");
    expect(await lists(old)).toBe(401);
    expect(await lists(renewed)).toBe(401);
    expect(await lists(await signInAs(user.id))).toBe(200);
    expect(await lists(user.cookie)).toBe(200);
  });

  it("does not end a sign-in made in the same second: each has an id of its own", async () => {
    const user = await newAccount();
    const key = /(dnk_[A-Za-z0-9_-]{43})/.exec(await (await user.web("POST", "/account/key")).text())![1]!;
    // The clock stands still, so that every sign-in and sign-out below is in one second.
    vi.spyOn(Date, "now").mockReturnValue(Date.now());
    const signIn = async () => cookieOf(await send("POST", "/signin", { form: { key }, headers: { Origin: ORIGIN } }));

    const first = await signIn();
    expect(await lists(first)).toBe(200);
    expect((await browse(first, "POST", "/logout")).status).toBe(303);
    const second = await signIn();
    const third = await signIn();
    expect(await lists(first)).toBe(401);
    expect(await lists(second)).toBe(200);
    expect(await lists(third)).toBe(200);
    expect((await browse(second, "GET", "/notes")).status).toBe(200);
    // Ending the second leaves the third.
    await browse(second, "POST", "/logout");
    expect(await lists(second)).toBe(401);
    expect(await lists(third)).toBe(200);
    expect(new Set([first, second, third].map((value) => value.split(".")[5])).size).toBe(3);
  });

  it("leaves other accounts, other browsers and the computers alone", async () => {
    const user = await newAccount();
    const other = await newAccount();
    const second = await signInAs(user.id, nowSeconds() - 60);
    await user.web("POST", "/logout");
    expect(await lists(second)).toBe(200);
    expect(await lists(other.cookie)).toBe(200);
    expect((await user.list()).status).toBe(200);
  });

  it("records nothing for a cookie that is not ours, expired, or missing, and is safe to repeat", async () => {
    const user = await newAccount();
    const forged = `${user.cookie.slice(0, -2)}${user.cookie.endsWith("AA") ? "BB" : "AA"}`;
    const expired = await cookie(session(user.id, { expiresAt: nowSeconds() - 5 }));
    for (const value of [forged, expired, ""]) {
      const reply = await send("POST", "/logout", { headers: { Origin: ORIGIN, Cookie: value } });
      expect(reply.headers.get("Location")).toBe("/signin");
    }
    expect((await revoked(user.id)).results).toHaveLength(0);
    await user.web("POST", "/logout");
    await user.web("POST", "/logout");
    expect((await revoked(user.id)).results).toHaveLength(1);
  });

  it("is removed with the account", async () => {
    const user = await newAccount();
    await user.web("POST", "/logout");
    await env.DB.prepare("DELETE FROM accounts WHERE id = ?1").bind(user.id).run();
    expect((await revoked(user.id)).results).toHaveLength(0);
  });
});

describe("the session cookie", () => {
  it("is accepted as it was made, and not when changed", async () => {
    const user = await newAccount();
    const other = await newAccount();
    const good = await cookie(session(user.id));
    expect(await lists(good)).toBe(200);
    for (const bad of [
      good.replace(user.id, other.id),
      good.replace(".1.", ".2."),
      // The old format, from before a sign-in had an id of its own.
      good.replace("v2.", "v1."),
      `${good.slice(0, -2)}${good.endsWith("AA") ? "BB" : "AA"}`,
      `${good}x`,
      "__Host-session=junk",
      await cookie(session(user.id), "another secret, long enough to be one"),
    ]) {
      expect(await lists(bad)).toBe(401);
    }
  });

  it("is found among other cookies", async () => {
    const user = await newAccount();
    expect(await lists(`a=1; ${await cookie(session(user.id))}; b=2`)).toBe(200);
  });

  it("stops at its expiry", async () => {
    const user = await newAccount();
    expect(await lists(await cookie(session(user.id, { expiresAt: nowSeconds() - 1 })))).toBe(401);
  });

  it("stops when the account's session_version moves on", async () => {
    const user = await newAccount();
    await env.DB.prepare("UPDATE accounts SET session_version = 2 WHERE id = ?1").bind(user.id).run();
    expect(await lists(user.cookie)).toBe(401);
  });

  it("is not renewed in its first day", async () => {
    const user = await newAccount();
    const fresh = await cookie(session(user.id, { expiresAt: nowSeconds() + SESSION_SECONDS - DAY + 60 }));
    expect((await browse(fresh, "GET", "/api/v1/notes")).headers.get("Set-Cookie")).toBeNull();
    expect((await browse(fresh, "GET", "/account")).headers.get("Set-Cookie")).toBeNull();
  });

  it("is renewed once a day old, keeping the time and the id of the sign-in", async () => {
    const user = await newAccount();
    const signedInAt = nowSeconds() - 3 * DAY;
    const id = newSessionId();
    const old = await cookie(session(user.id, { id, signedInAt, expiresAt: signedInAt + SESSION_SECONDS }));
    for (const path of ["/api/v1/notes", "/account"]) {
      const renewed = await sessionIn(await browse(old, "GET", path));
      expect(renewed).toMatchObject({ account: user.id, version: 1, signedInAt, id });
      expect(renewed!.expiresAt).toBeGreaterThan(nowSeconds() + SESSION_SECONDS - 60);
    }
  });

  it("keeps the time and the id of sign-in when the key is replaced", async () => {
    const user = await newAccount();
    const signedInAt = nowSeconds() - 3 * DAY;
    const id = newSessionId();
    const reply = await browse(await signInAs(user.id, signedInAt, id), "POST", "/account/key");
    expect(await sessionIn(reply)).toMatchObject({ version: 2, signedInAt, id });
    expect(reply.headers.getSetCookie()).toHaveLength(1);
  });

  it("is not renewed by signing out", async () => {
    const user = await newAccount();
    const signedInAt = nowSeconds() - 3 * DAY;
    const old = await cookie(session(user.id, { signedInAt, expiresAt: signedInAt + SESSION_SECONDS }));
    const reply = await browse(old, "POST", "/account/signout");
    expect(reply.headers.getSetCookie()).toEqual([expect.stringContaining("Max-Age=0")]);
  });

  it("that is junk costs no database read", async () => {
    const prepare = vi.fn(() => {
      throw new Error("no read expected");
    });
    const reply = await browse("__Host-session=junk", "GET", "/api/v1/notes", { env: { DB: { prepare } as never } });
    expect(reply.status).toBe(401);
    expect(prepare).not.toHaveBeenCalled();
  });

  it("with no session secret is a 503, not a way in", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const user = await newAccount();
    const reply = await browse(user.cookie, "GET", "/api/v1/notes", { env: { SESSION_SECRET: "short" } });
    expect(reply.status).toBe(503);
  });

  it("records the visit and the location, never the city", async () => {
    const user = await newAccount();
    await user.web("GET", "/account", { cf: { country: "VN", region: "Hanoi", city: "Hanoi" } });
    const row = await env.DB.prepare("SELECT country, city FROM accounts WHERE id = ?1").bind(user.id).first();
    expect(row).toEqual({ country: "VN", city: null });
  });
});

describe("the API with a cookie", () => {
  it("reads and writes, from the server's own Origin", async () => {
    const user = await newAccount();
    const put = await user.web("PUT", "/api/v1/notes/a", { json: { content: "from the web", base_version: 0 } });
    expect(put.status).toBe(200);
    expect((await user.web("PATCH", "/api/v1/notes/a", { json: { color: "red" } })).status).toBe(200);
    expect((await user.web("GET", "/api/v1/notes/a")).status).toBe(200);
    expect((await user.web("DELETE", "/api/v1/notes/a")).status).toBe(200);
  });

  it.each([{}, { Origin: "https://evil.example" }, { Origin: "null" }, { Origin: "http://example.com" }])(
    "refuses a write with the headers %o, and still reads",
    async (headers) => {
      const user = await newAccount();
      await user.save("a", "text");
      const options = { headers: { Cookie: user.cookie, ...headers } as Record<string, string> };
      for (const [method, json] of [["PUT", { content: "x", base_version: 1 }], ["PATCH", { color: "red" }], ["DELETE"]] as const) {
        const reply = await send(method, "/api/v1/notes/a", { ...options, json });
        expect(reply.status).toBe(403);
        expect(await reply.json()).toEqual({ error: "wrong origin" });
      }
      expect((await send("GET", "/api/v1/notes/a", options)).status).toBe(200);
      expect(await user.content("a")).toBe("text");
    },
  );

  it("counts the page as a device of its own", async () => {
    const user = await newAccount();
    await user.web("GET", "/api/v1/notes", { headers: { "X-Client": "phone", "X-Active": "1" } });
    const reply = await user.list({ headers: { "X-Client": "laptop" } });
    expect(reply.headers.get("X-Poll-Seconds")).toBe("30");
  });

  it("judges a request with an Authorization header by it alone", async () => {
    const user = await newAccount();
    for (const Authorization of ["Bearer junk", "Basic abc", ""]) {
      expect((await user.web("GET", "/api/v1/notes", { headers: { Authorization } })).status).toBe(401);
    }
    // A token needs no Origin, cookie or not.
    const put = await send("PUT", "/api/v1/notes/a", {
      token: user.token,
      json: { content: "x", base_version: 0 },
      headers: { Cookie: "__Host-session=junk" },
    });
    expect(put.status).toBe(200);
  });

  it("is limited by account", async () => {
    const user = await newAccount();
    const limit = vi.fn(async (_: RateLimitOptions) => ({ success: false }));
    const reply = await user.web("GET", "/api/v1/notes", { env: { LIMIT: { limit } } });
    expect(reply.status).toBe(429);
    expect(limit.mock.calls[0]![0]).toEqual({ key: `account:${user.id}` });
  });

  it.each(["suspended", "deleting"])("is refused while the account is %s", async (status) => {
    const user = await newAccount();
    await env.DB.prepare("UPDATE accounts SET status = ?2 WHERE id = ?1").bind(user.id, status).run();
    expect(await lists(user.cookie)).toBe(401);
  });
});

describe("a form", () => {
  const forms = [
    "/invite",
    "/signin",
    "/logout",
    "/account/tokens",
    "/account/tokens/x/revoke",
    "/account/key",
    "/account/signout",
    "/account/delete",
    "/account/delete/cancel",
  ];

  it.each([{}, { Origin: "https://evil.example" }, { Origin: "null" }])(
    "is refused with the headers %o",
    async (headers) => {
      const user = await newAccount();
      for (const path of forms) {
        if (path === "/account/delete/cancel") continue;
        const reply = await send("POST", path, {
          form: { confirm: "delete", name: "x" },
          headers: { Cookie: user.cookie, ...headers } as Record<string, string>,
        });
        expect([path, reply.status]).toEqual([path, 403]);
        expect(reply.headers.get("Set-Cookie")).toBeNull();
      }
      expect((await user.list()).status).toBe(200);
      expect((await user.web("GET", "/account")).status).toBe(200);
    },
  );
});

describe("the security headers", () => {
  const POLICY = "default-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'";

  it("are the same for static files, which do not pass through the Worker", () => {
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) expect(staticHeaders).toContain(`  ${name}: ${value}`);
  });

  it("are on every reply of the Worker", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const user = await newAccount();
    const down = () => {
      throw new Error("D1_ERROR: down");
    };
    const replies = [
      await send("GET", "/signin"),
      await user.web("GET", "/account"),
      await user.web("GET", "/account/export"),
      await user.list(),
      await user.web("GET", "/signin"),
      await send("GET", "/health"),
      await send("GET", "/api/v1/notes"),
      await send("GET", "/nothing"),
      await send("PUT", "/health"),
      await send("POST", "/signin", { body: "x".repeat(1024 * 1024 + 1), headers: { Origin: ORIGIN } }),
      await send("GET", "/api/v1/notes", { token: user.token, env: { DB: { prepare: down } as never } }),
    ];
    expect(replies.map((reply) => reply.status)).toEqual([200, 200, 200, 200, 303, 200, 401, 404, 405, 413, 503]);
    for (const reply of replies) {
      expect(reply.headers.get("Content-Security-Policy")).toBe(POLICY);
      expect(reply.headers.get("Strict-Transport-Security")).toBe("max-age=31536000");
      expect(reply.headers.get("X-Content-Type-Options")).toBe("nosniff");
      expect(reply.headers.get("Referrer-Policy")).toBe("same-origin");
      expect(reply.headers.get("Cache-Control")).toBe("no-store");
      expect(reply.headers.get("Access-Control-Allow-Origin")).toBeNull();
    }
  });
});
