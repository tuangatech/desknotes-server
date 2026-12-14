// src/http/origin.ts
// A change made with a cookie must come from the server's own pages (design 8.3).

import type { Context } from "hono";
import type { AppEnv } from "./env";

/** Whether the Origin header is this server's own. A missing one and "null" are not. */
export const sameOrigin = (c: Context<AppEnv>): boolean => c.req.header("Origin") === new URL(c.req.url).origin;
