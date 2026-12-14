// src/api/presence.ts
// Notes which client is in use (spec 8.2): a window that just became active, or a write that was not
// refused.

import { createMiddleware } from "hono/factory";
import { notePresence } from "../db/presence";
import { clientId } from "../http/client";
import type { AppEnv } from "../http/env";
import { logError } from "../http/errors";

export const trackPresence = createMiddleware<AppEnv>(async (c, next) => {
  await next();
  const { status, ok } = c.res;
  if (status === 401 || status === 429 || status >= 500) return;

  const client = clientId(c.req.header("X-Client"));
  const reading = c.req.method === "GET" || c.req.method === "HEAD";
  const inUse = reading ? c.req.header("X-Active") === "1" && client !== null : ok;
  if (!inUse) return;
  try {
    // A write without an id counts as another device, so it goes under "".
    await notePresence(c.env.DB, c.get("account"), client ?? "");
  } catch (error) {
    logError(error);
  }
});
