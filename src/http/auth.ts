// src/http/auth.ts
// The credential, then the rate limit, then the account's state (design 4.1).

import type { Context } from "hono";
import { createMiddleware } from "hono/factory";
import { accountIdFromCredential } from "../auth/account-id";
import { bearerToken, hashSecret } from "../auth/token";
import { findToken, noteSeen } from "../db/accounts";
import { computerFrom, locationOf } from "./client";
import type { AppEnv } from "./env";
import { logError } from "./errors";
import { json } from "./json";

const UNAUTHORIZED = { error: "unauthorized" };

/** A 429 when this account or address is over its requests a minute. */
async function overLimit(c: Context<AppEnv>, key: string): Promise<Response | null> {
  const { success } = await c.env.LIMIT.limit({ key });
  if (success) return null;
  const reply = json({ error: "too many requests" }, 429);
  reply.headers.set("Retry-After", "60");
  return reply;
}

/** Lets through a request with a working computer token, and sets the account. */
export const requireToken = createMiddleware<AppEnv>(async (c, next) => {
  const token = bearerToken(c.req.header("Authorization"));
  // The form is checked first, so junk costs no database read.
  const hash = token ? await hashSecret(token) : null;
  const owner = hash ? await findToken(c.env.DB, hash) : null;

  if (!hash || !owner) {
    // The address is a key for the limit only: it is neither stored nor logged.
    const address = c.req.header("CF-Connecting-IP") ?? "unknown";
    return (await overLimit(c, `ip:${address}`)) ?? json(UNAUTHORIZED, 401);
  }
  const limited = await overLimit(c, `account:${owner.account_id}`);
  if (limited) return limited;
  if (owner.status !== "active") return json(UNAUTHORIZED, 401);

  c.set("account", accountIdFromCredential(owner.account_id));
  try {
    await noteSeen(c.env.DB, hash, owner, computerFrom(c.req.header("User-Agent")), locationOf(c.req.raw));
  } catch (error) {
    // A record of use must not stop reading when the day's writes are used up.
    logError(error);
  }
  await next();
});
