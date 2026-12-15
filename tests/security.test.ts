// tests/security.test.ts
// Who gets in, the rate limit, errors, the log line and the record of use (design 4.1 and 8.3).

import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import { newAccount, newToken, send } from "./helpers";

afterEach(() => vi.restoreAllMocks());

const CALLS = [
  ["GET", "/api/v1/notes"],
  ["GET", "/api/v1/notes/main"],
  ["PUT", "/api/v1/notes/main"],
  ["PATCH", "/api/v1/notes/main"],
  ["DELETE", "/api/v1/notes/main"],
] as const;

async function expectRefused(headers: Record<string, string>): Promise<void> {
  for (const [method, path] of CALLS) {
    const reply = await send(method, path, { headers });
    expect(reply.status).toBe(401);
    expect(reply.headers.get("Cache-Control")).toBe("no-store");
    expect(await reply.json()).toEqual({ error: "unauthorized" });
  }
}

describe("the credential", () => {
  it("is needed on every call", async () => {
    await expectRefused({});
  });

  it("must be a token that exists", async () => {
    const { token } = await newAccount();
    for (const value of [`Bearer ${newToken()}`, token, `Basic ${token}`, `Bearer ${token}x`, "Bearer "]) {
      await expectRefused({ Authorization: value });
    }
    // An account key is not a token.
    await expectRefused({ Authorization: `Bearer dnk_${token.slice(3)}` });
  });

  it("stops working when revoked", async () => {
    const user = await newAccount();
    await env.DB.prepare("DELETE FROM tokens WHERE account_id = ?1").bind(user.id).run();
    await expectRefused({ Authorization: `Bearer ${user.token}` });
  });

  it.each(["invited", "suspended", "deleting"])("is refused while the account is %s", async (status) => {
    const user = await newAccount();
    await env.DB.prepare("UPDATE accounts SET status = ?2 WHERE id = ?1").bind(user.id, status).run();
    await expectRefused({ Authorization: `Bearer ${user.token}` });
  });

  it("is stored as a hash only", async () => {
    const { token } = await newAccount();
    const { results } = await env.DB.prepare("SELECT * FROM tokens").all();
    expect(JSON.stringify(results)).not.toContain(token.slice(3));
  });

  it("is not looked up when its form is wrong", async () => {
    const prepare = vi.fn(() => {
      throw new Error("no read expected");
    });
    const reply = await send("GET", "/api/v1/notes", { token: "junk", env: { DB: { prepare } as never } });
    expect(reply.status).toBe(401);
    expect(prepare).not.toHaveBeenCalled();
  });
});

describe("the rate limit", () => {
  const limiter = (success: boolean) => vi.fn(async (_: RateLimitOptions) => ({ success }));

  it("counts by account, and by address without one", async () => {
    const user = await newAccount();
    const limit = limiter(true);
    const headers = { "CF-Connecting-IP": "203.0.113.9" };
    await user.list({ env: { LIMIT: { limit } }, headers });
    await send("GET", "/api/v1/notes", { env: { LIMIT: { limit } }, headers });
    await send("GET", "/api/v1/notes", { token: newToken(), env: { LIMIT: { limit } }, headers });
    expect(limit.mock.calls.map(([options]) => options.key)).toEqual([
      `account:${user.id}`,
      "ip:203.0.113.9",
      "ip:203.0.113.9",
    ]);
  });

  it("answers 429 with Retry-After, and writes nothing", async () => {
    const user = await newAccount();
    const env_ = { LIMIT: { limit: limiter(false) } };
    for (const reply of [await user.put("a", "text", 0, {}, { env: env_ }), await send("GET", "/api/v1/notes", { env: env_ })]) {
      expect(reply.status).toBe(429);
      expect(reply.headers.get("Retry-After")).toBe("60");
      expect(await reply.json()).toEqual({ error: "too many requests" });
    }
    expect(await user.count()).toBe(1);
  });

  it("is the Worker's binding", async () => {
    const user = await newAccount();
    let status = 200;
    for (let i = 0; i < 300 && status === 200; i++) status = (await user.list({ env: { LIMIT: env.LIMIT } })).status;
    expect(status).toBe(429);
  });
});

describe("paths and methods", () => {
  it.each([
    ["POST", "/api/v1/notes", "GET, HEAD"],
    ["DELETE", "/api/v1/notes", "GET, HEAD"],
    ["POST", "/api/v1/notes/main", "GET, HEAD, PUT, PATCH, DELETE"],
    ["OPTIONS", "/api/v1/notes/main", "GET, HEAD, PUT, PATCH, DELETE"],
  ])("%s %s is a 405", async (method, path, allow) => {
    const { token } = await newAccount();
    const reply = await send(method, path, { token });
    expect(reply.status).toBe(405);
    expect(reply.headers.get("Allow")).toBe(allow);
    expect(reply.headers.get("Access-Control-Allow-Origin")).toBeNull();
  });

  it.each(["/api/v1", "/api/v1/notes/", "/api/v1/notes/a/b", "/api/v2/notes", "/nothing"])(
    "%s is a 404 in JSON",
    async (path) => {
      const reply = await send("GET", path);
      expect(reply.status).toBe(404);
      expect(await reply.json()).toEqual({ error: "not found" });
    },
  );

  it("takes a DELETE with no body and no content type", async () => {
    const user = await newAccount();
    await user.save("a", "text");
    expect((await user.remove("a")).status).toBe(200);
  });
});

describe("a database error", () => {
  it("is a 503 on every call, never a 4xx", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { token } = await newAccount();
    const down = () => {
      throw new Error("D1_ERROR: exceeded the daily quota");
    };
    for (const [method, path] of CALLS) {
      const reply = await send(method, path, { token, env: { DB: { prepare: down } as never } });
      expect(reply.status).toBe(503);
      expect(await reply.json()).toEqual({ error: "server error" });
    }
  });

  it("in the record of use does not stop a read", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const user = await newAccount();
    // Every write fails, as when the day's rows are used up.
    const DB = {
      prepare: (sql: string) => {
        if (/^\s*(UPDATE|INSERT|DELETE)/.test(sql)) throw new Error("D1_ERROR: exceeded the daily quota");
        return env.DB.prepare(sql);
      },
      batch: (statements: D1PreparedStatement[]) => env.DB.batch(statements),
    } as unknown as D1Database;
    const options = { env: { DB }, headers: { "X-Client": "laptop", "X-Active": "1" } };
    expect((await user.list(options)).status).toBe(200);
    expect((await user.read("main", options)).status).toBe(200);
    expect((await user.put("a", "text", 0, {}, { env: { DB } })).status).toBe(503);
    expect(log).toHaveBeenCalled();
  });
});

describe("the log line", () => {
  it("has the route, status, account and location, and nothing private", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const user = await newAccount();
    await user.put("secret-uid", "secret text", 0, {}, {
      headers: { "CF-Connecting-IP": "203.0.113.9" },
      cf: { country: "VN", region: "Hanoi", city: "Hanoi" },
    });
    expect(log).toHaveBeenCalledTimes(1);
    const line = String(log.mock.calls[0]![0]);
    expect(JSON.parse(line)).toEqual({
      method: "PUT",
      route: "/api/v1/notes/:uid",
      status: 200,
      ms: expect.any(Number),
      account: user.id,
      country: "VN",
      region: "Hanoi",
      city: null,
    });
    for (const secret of [user.token, "203.0.113.9", "secret text", "secret-uid"]) expect(line).not.toContain(secret);
  });

  it("never carries the address asked for", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    await send("GET", "/api/private-words?code=abc");
    expect(String(log.mock.calls[0]![0])).not.toContain("private-words");
  });
});

describe("the record of use", () => {
  const account = (id: string) =>
    env.DB.prepare("SELECT last_seen_at, country, region, city FROM accounts WHERE id = ?1").bind(id).first();
  const token = (id: string) =>
    env.DB.prepare("SELECT app_version, system, last_used_at FROM tokens WHERE account_id = ?1").bind(id).first();
  const headers = { "User-Agent": "DeskNotesCommunity/1.4.0 (windows)", "CF-Connecting-IP": "203.0.113.9" };
  const hanoi = { country: "VN", region: "Hanoi", city: "Hanoi" };

  it("has the app's version and system, and where the request came from", async () => {
    const user = await newAccount();
    await user.list({ headers, cf: hanoi });
    expect(await account(user.id)).toMatchObject({ country: "VN", region: "Hanoi", city: null });
    expect(await token(user.id)).toMatchObject({
      app_version: "1.4.0",
      system: "windows",
      last_used_at: expect.any(String),
    });
  });

  it("is written at most hourly", async () => {
    const user = await newAccount();
    await user.list({ headers, cf: hanoi });
    await env.DB.prepare("UPDATE tokens SET last_used_at = datetime('now', '-30 minutes') WHERE account_id = ?1")
      .bind(user.id)
      .run();
    const before = await token(user.id);
    await user.list({ headers, cf: { country: "FR" } });
    expect(await token(user.id)).toEqual(before);
    expect(await account(user.id)).toMatchObject({ country: "VN", region: "Hanoi" });

    await env.DB.prepare("UPDATE accounts SET last_seen_at = datetime('now', '-2 hours') WHERE id = ?1")
      .bind(user.id)
      .run();
    await user.list({ headers, cf: { country: "FR" } });
    // The latest location only: what is missing is not filled in from before.
    expect(await account(user.id)).toMatchObject({ country: "FR", region: null, city: null });
  });

  it("holds no IP address", async () => {
    const user = await newAccount();
    await user.put("a", "text", 0, {}, { headers: { ...headers, "X-Client": "laptop" }, cf: hanoi });
    for (const table of ["accounts", "tokens", "presence", "notes", "backups", "settings", "admin_log"]) {
      const { results } = await env.DB.prepare(`SELECT * FROM ${table}`).all();
      expect(JSON.stringify(results)).not.toContain("203.0.113.9");
    }
  });
});
