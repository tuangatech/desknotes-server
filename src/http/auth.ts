// src/http/auth.ts
// The API's guard: the credential, then the rate limit, then the account's state, then the Origin of
// a change made with a cookie (design 4.1).

import type { Context, Next } from "hono";
import { createMiddleware } from "hono/factory";
import { accountIdFromCredential } from "../auth/account-id";
import { bearerToken, hashSecret } from "../auth/token";
import { findToken, noteSeen } from "../db/accounts";
import { computerFrom, locationOf } from "./client";
import type { AppEnv } from "./env";
import { logError } from "./errors";
import { json } from "./json";
import { addressKey, overLimit } from "./limit";
import { sameOrigin } from "./origin";
import { sessionOf, withSession, type SignedIn } from "./session";

const unauthorized = () => json({ error: "unauthorized" }, 401);

/**
 * Whether the request names another account than its credential's. A client may say which account
 * it is working for, so that nothing typed under one is stored under another (spec 6.1). The header
 * picks no account: the credential does.
 */
function forAnother(c: Context<AppEnv>, account: string): boolean {
  const named = c.req.header("X-Account");
  return named !== undefined && named !== account;
}

/** A request with a computer token, or with nothing that signs it in. */
async function byToken(c: Context<AppEnv>, header: string | undefined, next: Next): Promise<Response | void> {
  const token = bearerToken(header);
  // The form is checked first, so junk costs no database read.
  const hash = token ? await hashSecret(token) : null;
  const owner = hash ? await findToken(c.env.DB, hash) : null;

  if (!hash || !owner) return (await overLimit(c, addressKey(c))) ?? unauthorized();
  const limited = await overLimit(c, `account:${owner.account_id}`);
  if (limited) return limited;
  if (owner.status !== "active" || forAnother(c, owner.account_id)) return unauthorized();

  c.set("account", accountIdFromCredential(owner.account_id));
  try {
    await noteSeen(c.env.DB, hash, owner, computerFrom(c.req.header("User-Agent")), locationOf(c.req.raw));
  } catch (error) {
    // A record of use must not stop reading when the day's writes are used up.
    logError(error);
  }
  await next();
}

/** A request from the web page. */
async function byCookie(c: Context<AppEnv>, signed: SignedIn, next: Next): Promise<Response | void> {
  const limited = await overLimit(c, `account:${signed.owner.id}`);
  if (limited) return limited;
  if (signed.owner.status !== "active" || forAnother(c, signed.owner.id)) return unauthorized();
  const reading = c.req.method === "GET" || c.req.method === "HEAD";
  if (!reading && !sameOrigin(c)) return json({ error: "wrong origin" }, 403);
  await withSession(c, signed, next);
}

/** Lets through a request with a working computer token or web session, and sets the account. */
export const requireCredential = createMiddleware<AppEnv>(async (c, next) => {
  const header = c.req.header("Authorization");
  // A request with an Authorization header is judged by it alone.
  const signed = header === undefined ? await sessionOf(c) : null;
  return signed ? byCookie(c, signed, next) : byToken(c, header, next);
});
