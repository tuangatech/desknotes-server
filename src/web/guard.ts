// src/web/guard.ts
// The guards of the web pages (design 4.1): the rate limit, the session, the account's state and the
// Origin of every form.

import type { Context } from "hono";
import { createMiddleware } from "hono/factory";
import type { Status } from "../db/accounts";
import type { AppEnv } from "../http/env";
import { json } from "../http/json";
import { addressKey, overLimit } from "../http/limit";
import { sameOrigin } from "../http/origin";
import { sessionOf, withSession } from "../http/session";
import { message, redirect } from "./page";

const tooMany = (c: Context<AppEnv>) => () =>
  message(c, "Slow down", "Too many requests. Wait a minute and try again.", 429, ["/signin", "Sign in"]);
const wrongOrigin = (c: Context<AppEnv>) =>
  message(c, "Not accepted", "That form did not come from this site. Open the page again.", 403);

export const changes = (method: string) => method !== "GET" && method !== "HEAD";

/** For the pages open to everyone: limited by IP address, forms from this site only. */
export const openToAll = createMiddleware<AppEnv>(async (c, next) => {
  const limited = await overLimit(c, addressKey(c), tooMany(c));
  if (limited) return limited;
  if (changes(c.req.method) && !sameOrigin(c)) return wrongOrigin(c);
  await next();
});

/** For the pages of a signed-in user, in one of these states (spec 4.3). */
export const signedIn = (...allowed: Status[]) =>
  createMiddleware<AppEnv>(async (c, next) => {
    const signed = await sessionOf(c);
    if (!signed) return (await overLimit(c, addressKey(c), tooMany(c))) ?? redirect("/signin");
    const limited = await overLimit(c, `account:${signed.owner.id}`, tooMany(c));
    if (limited) return limited;
    if (!allowed.includes(signed.owner.status)) {
      // A page leads to the account page, which says why; a form is refused.
      if (!changes(c.req.method)) return redirect("/account");
      return message(c, "Not available", `This cannot be done while your account is ${signed.owner.status}.`, 403);
    }
    if (changes(c.req.method) && !sameOrigin(c)) return wrongOrigin(c);
    await withSession(c, signed, next);
  });

/** For the export calls: the cookie only, never a token, and JSON replies (spec 9.2). */
export const signedInForData = createMiddleware<AppEnv>(async (c, next) => {
  const signed = c.req.header("Authorization") === undefined ? await sessionOf(c) : null;
  if (!signed) return (await overLimit(c, addressKey(c))) ?? json({ error: "unauthorized" }, 401);
  const limited = await overLimit(c, `account:${signed.owner.id}`);
  if (limited) return limited;
  // A suspended account can still take its data with it.
  if (signed.owner.status !== "active" && signed.owner.status !== "suspended") {
    return json({ error: "not available" }, 403);
  }
  await withSession(c, signed, next);
});

/** The fields of a submitted form. */
export async function formOf(c: Context<AppEnv>): Promise<URLSearchParams> {
  return new URLSearchParams(await c.req.text());
}
