// ping/src/index.ts
// POST /v1/ping adds one to a daily total; GET /health says that the service and its database work.
// Of the address, only the country code is kept. The app's random id is kept until its day is over,
// so that a second ping of the day is not counted.

import { readPing, type Ping } from "./ping";

export interface PingEnv {
  DB: D1Database;
  LIMIT: RateLimit;
}

const MAX_BYTES = 256;

const reply = (status: number, headers: Record<string, string> = {}): Response =>
  new Response(null, { status, headers: { "Cache-Control": "no-store", ...headers } });

/** Counted in memory by Cloudflare, per address. Nothing is written. */
async function allowed(env: PingEnv, request: Request, what: string): Promise<boolean> {
  const address = request.headers.get("CF-Connecting-IP") ?? "unknown";
  const { success } = await env.LIMIT.limit({ key: `${what}:${address}` });
  return success;
}

/** The body as text, or null when it is larger than a ping can be. Reading stops there. */
async function readBody(request: Request): Promise<string | null> {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.byteLength;
    if (size > MAX_BYTES) {
      await reader.cancel();
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
}

/** Two letters, as Cloudflare worked it out from the address; "XX" when it cannot tell (Tor is "T1"). */
function countryOf(request: Request): string {
  const country = request.cf?.country;
  return typeof country === "string" && /^[A-Z]{2}$/.test(country) ? country : "XX";
}

/** Counts the ping unless its id has pinged today. A batch is one transaction. */
async function count(db: D1Database, ping: Ping, country: string): Promise<void> {
  await db.batch([
    db
      .prepare(
        `INSERT INTO ping_counts (day, scene, app, os, mode, country, pings, month_first)
         SELECT date('now'), ?1, ?2, ?3, ?4, ?5, 1, ?6
          WHERE NOT EXISTS (SELECT 1 FROM ping_seen WHERE day = date('now') AND id = ?7)
         ON CONFLICT (day, scene, app, os, mode, country) DO UPDATE
         SET pings = pings + 1, month_first = month_first + excluded.month_first`,
      )
      .bind(ping.scene, ping.app, ping.os, ping.mode, country, ping.firstThisMonth ? 1 : 0, ping.id),
    db.prepare("INSERT OR IGNORE INTO ping_seen (day, id) VALUES (date('now'), ?1)").bind(ping.id),
  ]);
}

async function handlePing(request: Request, env: PingEnv): Promise<Response> {
  if (!(await allowed(env, request, "ping"))) return reply(429, { "Retry-After": "60" });
  const type = request.headers.get("Content-Type")?.split(";")[0]?.trim().toLowerCase();
  if (type !== "application/json") return reply(400);
  const text = await readBody(request);
  if (text === null) return reply(413);
  const ping = readPing(text);
  if (!ping) return reply(400);
  await count(env.DB, ping, countryOf(request));
  return reply(204);
}

async function handleHealth(request: Request, env: PingEnv): Promise<Response> {
  if (!(await allowed(env, request, "health"))) return reply(429, { "Retry-After": "60" });
  await env.DB.prepare("SELECT 1 FROM ping_counts LIMIT 1").first();
  return reply(200);
}

export default {
  /** The daily job: the ids of earlier days are no longer needed. */
  async scheduled(_controller: ScheduledController, env: PingEnv): Promise<void> {
    await env.DB.prepare("DELETE FROM ping_seen WHERE day < date('now')").run();
  },

  async fetch(request: Request, env: PingEnv): Promise<Response> {
    const { pathname } = new URL(request.url);
    try {
      if (pathname === "/v1/ping") {
        return request.method === "POST" ? await handlePing(request, env) : reply(405, { Allow: "POST" });
      }
      if (pathname === "/health") {
        return request.method === "GET" ? await handleHealth(request, env) : reply(405, { Allow: "GET" });
      }
      return reply(404);
    } catch (error) {
      // The message only: never the request.
      console.error("request failed:", error instanceof Error ? error.message : "unknown error");
      return reply(503);
    }
  },
};
