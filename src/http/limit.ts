// src/http/limit.ts
// Requests a minute, by account, or by IP address before signing in (design 4.1).

import type { Context } from "hono";
import { addressGroup } from "./address";
import type { AppEnv } from "./env";
import { json } from "./json";

const RETRY_SECONDS = "60";

/** The limit's key for a caller who is not signed in: an IPv6 address counts as its /64. The address is neither stored nor logged. */
export const addressKey = (c: Context<AppEnv>): string => `ip:${addressGroup(c.req.header("CF-Connecting-IP"))}`;

/** A 429 when this account or address is over its requests a minute, else null. */
export async function overLimit(
  c: Context<AppEnv>,
  key: string,
  reply: () => Response | Promise<Response> = () => json({ error: "too many requests" }, 429),
): Promise<Response | null> {
  const { success } = await c.env.LIMIT.limit({ key });
  if (success) return null;
  const refused = await reply();
  refused.headers.set("Retry-After", RETRY_SECONDS);
  return refused;
}
