// tests/ping.test.ts
// The usage ping Worker (ping/), against a real local D1 with its own migration.

import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import worker, { MAX_PINGS_DAY, MAX_VERSIONS_DAY, type PingEnv } from "../ping/src/index";
import raw from "../ping/wrangler.jsonc?raw";

const good = { v: 1, scene: "farmhouse", app: "0.4.1", os: "win32", mode: "desktop", firstThisMonth: false };

/** Another installation's id each time, unless a test says otherwise. */
const from = (change: object = {}) => ({ ...good, id: crypto.randomUUID(), ...change });

const open: PingEnv = { DB: env.PING_DB, LIMIT: { limit: async () => ({ success: true }) } };

interface Options {
  method?: string;
  path?: string;
  country?: string;
  type?: string;
  bindings?: PingEnv;
  address?: string;
}

function send(body: unknown, { method = "POST", path = "/v1/ping", country, type = "application/json", bindings = open, address = "203.0.113.7" }: Options = {}) {
  const request = new Request(`https://ping.test${path}`, {
    method,
    headers: { "Content-Type": type, "CF-Connecting-IP": address },
    body: method === "GET" ? null : typeof body === "string" ? body : JSON.stringify(body),
    cf: country ? { country } : {},
  });
  return worker.fetch(request, bindings);
}

const rows = async () => (await env.PING_DB.prepare("SELECT * FROM ping_counts ORDER BY country, scene").all()).results;
const seen = async () => (await env.PING_DB.prepare("SELECT day, id FROM ping_seen ORDER BY day").all()).results;

beforeEach(() =>
  env.PING_DB.batch([
    env.PING_DB.prepare("DELETE FROM ping_counts"),
    env.PING_DB.prepare("DELETE FROM ping_seen"),
    env.PING_DB.prepare("DELETE FROM ping_cap"),
    env.PING_DB.prepare("DELETE FROM ping_versions"),
  ]),
);

const taken = async () => (await env.PING_DB.prepare("SELECT day, pings FROM ping_cap ORDER BY day").all()).results;
const today = () => new Date().toISOString().slice(0, 10);

describe("POST /v1/ping", () => {
  it("adds up pings of one kind in one row, counting the firsts of the month apart", async () => {
    expect((await send(from({ firstThisMonth: true }), { country: "US" })).status).toBe(204);
    expect((await send(from(), { country: "US" })).status).toBe(204);
    const today = new Date().toISOString().slice(0, 10);
    expect(await rows()).toEqual([
      { day: today, scene: "farmhouse", app: "0.4.1", os: "win32", mode: "desktop", country: "US", pings: 2, month_first: 1 },
    ]);
  });

  it("writes XX for a country that is unknown or not two letters", async () => {
    await send(from());
    await send(from(), { country: "T1" });
    expect(await rows()).toMatchObject([{ country: "XX", pings: 2 }]);
  });

  it("takes every allowed value and a version with a suffix", async () => {
    for (const change of [{ scene: "fishtank" }, { scene: "lake" }, { scene: "other" }, { os: "darwin" }, { mode: "window" }, { app: "10.0.0-beta.1" }]) {
      expect((await send(from(change))).status, JSON.stringify(change)).toBe(204);
    }
  });

  it.each([
    ["a missing field", { ...good, mode: undefined }],
    ["an extra field", { ...good, id: crypto.randomUUID(), name: "x" }],
    ["no id", good],
    ["an id that is not a random UUID", { ...good, id: "abc" }],
    ["an id in capitals", { ...good, id: crypto.randomUUID().toUpperCase() }],
    ["another version of the request", { ...good, v: 2 }],
    ["an unknown scene", { ...good, scene: "castle" }],
    ["an unknown system", { ...good, os: "linux" }],
    ["a bad app version", { ...good, app: "0.4" }],
    ["an app version over 40 characters", { ...good, app: `1.2.3-${"a".repeat(31)}.${"b".repeat(5)}` }],
    ["a flag that is not a boolean", { ...good, firstThisMonth: 1 }],
    ["a list", [good]],
    ["null", "null"],
    ["text that is not JSON", "hello"],
    ["no body", ""],
  ])("answers 400 to %s and writes nothing", async (_name, body) => {
    expect((await send(body)).status).toBe(400);
    expect(await rows()).toEqual([]);
  });

  it("counts an id once a day, and answers 204 again so that the app stops asking", async () => {
    const ping = from({ firstThisMonth: true });
    expect((await send(ping, { country: "US" })).status).toBe(204);
    expect((await send(ping, { country: "US" })).status).toBe(204);
    expect((await send({ ...ping, scene: "lake" }, { country: "DE" })).status).toBe(204);
    expect(await rows()).toMatchObject([{ country: "US", scene: "farmhouse", pings: 1, month_first: 1 }]);
    expect(await seen()).toHaveLength(1);
  });

  it("counts the same id again on another day, and the daily job removes the earlier days", async () => {
    const ping = from();
    await env.PING_DB.prepare("INSERT INTO ping_seen (day, id) VALUES (date('now', '-1 day'), ?1)").bind(ping.id).run();
    expect((await send(ping)).status).toBe(204);
    expect(await rows()).toMatchObject([{ pings: 1 }]);
    expect(await seen()).toHaveLength(2);
    await worker.scheduled({} as ScheduledController, open);
    expect(await seen()).toEqual([{ day: new Date().toISOString().slice(0, 10), id: ping.id }]);
  });

  it("counts the pings of the day, repeats of an id included, in one row", async () => {
    const ping = from();
    await send(ping);
    await send(ping);
    await send(from());
    expect(await taken()).toEqual([{ day: today(), pings: 3 }]);
  });

  it("stops counting at the day's ceiling, answers as before, and writes no row past it", async () => {
    await env.PING_DB.prepare("INSERT INTO ping_cap (day, pings) VALUES (date('now'), ?1)").bind(MAX_PINGS_DAY - 1).run();
    expect((await send(from())).status).toBe(204);
    expect(await rows()).toMatchObject([{ pings: 1 }]);
    expect(await seen()).toHaveLength(1);

    // The ceiling is reached: a new id, an id seen today and a new kind of ping all leave the database as it was.
    const before = JSON.stringify([await rows(), await seen(), await taken()]);
    const known = (await seen())[0]!["id"] as string;
    for (const ping of [from(), from({ scene: "lake", os: "darwin" }), from({ id: known })]) {
      expect((await send(ping, { country: "DE" })).status).toBe(204);
    }
    expect(JSON.stringify([await rows(), await seen(), await taken()])).toBe(before);
    expect(await taken()).toEqual([{ day: today(), pings: MAX_PINGS_DAY }]);
  });

  it("names a limited number of versions a day, and counts further ones as other", async () => {
    await env.PING_DB.batch(
      Array.from({ length: MAX_VERSIONS_DAY - 1 }, (_, n) =>
        env.PING_DB.prepare("INSERT INTO ping_versions (day, app) VALUES (date('now'), ?1)").bind(`0.0.${n}`),
      ),
    );
    for (const app of ["1.0.0", "2.0.0", "3.0.0", "1.0.0"]) expect((await send(from({ app }))).status).toBe(204);
    const counted = (await rows()).map((row) => [row["app"], row["pings"]]).sort();
    expect(counted).toEqual([["1.0.0", 2], ["other", 2]]);

    await env.PING_DB.prepare("UPDATE ping_versions SET day = date('now', '-1 day')").run();
    await worker.scheduled({} as ScheduledController, open);
    expect((await env.PING_DB.prepare("SELECT * FROM ping_versions").all()).results).toEqual([]);
  });

  it("starts each day's count again, and the daily job keeps the earlier days for 30 days", async () => {
    const day = (n: number) => env.PING_DB.prepare("SELECT date('now', ?1) AS day").bind(`-${n} days`).first<string>("day");
    const [yesterday, kept, gone] = [(await day(1))!, (await day(30))!, (await day(31))!];
    await env.PING_DB.batch(
      [yesterday, kept, gone].map((at) =>
        env.PING_DB.prepare("INSERT INTO ping_cap (day, pings) VALUES (?1, ?2)").bind(at, MAX_PINGS_DAY),
      ),
    );
    expect((await send(from())).status).toBe(204);
    expect(await rows()).toMatchObject([{ pings: 1 }]);
    await worker.scheduled({} as ScheduledController, open);
    expect(await taken()).toEqual([
      { day: kept, pings: MAX_PINGS_DAY },
      { day: yesterday, pings: MAX_PINGS_DAY },
      { day: today(), pings: 1 },
    ]);
  });

  it("answers 400 to another content type, and takes one with a charset", async () => {
    expect((await send(from(), { type: "text/plain" })).status).toBe(400);
    expect((await send(from(), { type: "application/json; charset=utf-8" })).status).toBe(204);
  });

  it("answers 413 to a body over 256 bytes", async () => {
    expect((await send(JSON.stringify(from()).padEnd(257))).status).toBe(413);
    expect((await send(JSON.stringify(from()).padEnd(256))).status).toBe(204);
  });

  it("answers 429 by address when the limit is reached, and writes nothing", async () => {
    const keys: string[] = [];
    const closed: PingEnv = { DB: env.PING_DB, LIMIT: { limit: async ({ key }) => (keys.push(key), { success: false }) } };
    const answer = await send(from(), { bindings: closed });
    expect(answer.status).toBe(429);
    expect(answer.headers.get("Retry-After")).toBe("60");
    expect(keys).toEqual(["ping:203.0.113.7"]);
    expect(await rows()).toEqual([]);
  });

  it("limits an IPv6 caller by its /64, so that new addresses of one network share a count", async () => {
    const keys: string[] = [];
    const watching: PingEnv = { DB: env.PING_DB, LIMIT: { limit: async ({ key }) => (keys.push(key), { success: true }) } };
    await send(from(), { bindings: watching, address: "2001:db8:abcd:12:1:2:3:4" });
    await send(from(), { bindings: watching, address: "2001:db8:abcd:12:ffff:eeee:dddd:cccc" });
    expect(keys).toEqual(["ping:2001:db8:abcd:12::/64", "ping:2001:db8:abcd:12::/64"]);
  });

  it("answers 503 when the database fails, so that the app tries again", async () => {
    const broken: PingEnv = { ...open, DB: { prepare: () => { throw new Error("down"); } } as unknown as D1Database };
    expect((await send(from(), { bindings: broken })).status).toBe(503);
    expect((await send(null, { method: "GET", path: "/health", bindings: broken })).status).toBe(503);
  });
});

describe("the other requests", () => {
  it("answers 200 with nothing on /health", async () => {
    const answer = await send(null, { method: "GET", path: "/health" });
    expect(answer.status).toBe(200);
    expect(await answer.text()).toBe("");
  });

  it("has no way to read the counts", async () => {
    expect((await send(null, { method: "GET" })).status).toBe(405);
    expect((await send(null, { method: "GET", path: "/" })).status).toBe(404);
    expect((await send(good, { path: "/v1/ping/" })).status).toBe(404);
  });
});

describe("ping/wrangler.jsonc", () => {
  const config = JSON.parse(raw.replace(/^\s*\/\/.*$/gm, ""));
  const staging = config.env.staging;

  it("has its own Worker, databases and limiters, and records no address", () => {
    expect(config.name).toBe("usage-ping");
    expect(config.d1_databases[0]).toMatchObject({ database_name: "usage-ping", database_id: "local-ping" });
    expect(staging.d1_databases[0]).toMatchObject({ database_name: "usage-ping-staging", database_id: "local-ping-staging" });
    // Desktop Kit uses 1001 and 1002: a shared number would share the count.
    expect([config.ratelimits[0].namespace_id, staging.ratelimits[0].namespace_id]).toEqual(["2001", "2002"]);
    expect(config.observability.logs.invocation_logs).toBe(false);
    expect(config.preview_urls).toBe(false);
    // Without it the ids would be kept for good.
    expect([config.triggers.crons, staging.triggers.crons]).toEqual([["5 0 * * *"], ["5 0 * * *"]]);
    expect(raw).not.toMatch(/\b[0-9a-f]{32}\b|"account_id"/);
  });
});
