// What the calls of /api/v1 share.

import { createMiddleware } from "hono/factory";
import type { AppEnv } from "../http/env";
import { json } from "../http/json";

/** The reply to a write over the account's day. */
export function dailyLimit(): Response {
  const reply = json({ error: "daily limit reached" }, 429);
  reply.headers.set("Retry-After", "3600");
  return reply;
}

/** PUT and PATCH carry JSON. */
export const requireJson = createMiddleware<AppEnv>(async (c, next) => {
  const type = c.req.header("Content-Type")?.split(";")[0]?.trim().toLowerCase();
  if (type !== "application/json") return json({ error: "content type must be application/json" }, 415);
  await next();
});
