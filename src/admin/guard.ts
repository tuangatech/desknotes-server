// The door of the admin pages (spec 10, design 8.6). Everyone who is not an admin gets the same 404
// as for a path that does not exist.

import { createMiddleware } from "hono/factory";
import { html } from "hono/html";
import { nowSeconds } from "../auth/session";
import type { AppEnv } from "../http/env";
import { addressKey, overLimit } from "../http/limit";
import { sameOrigin } from "../http/origin";
import { sessionOf, withSession } from "../http/session";
import { changes } from "../web/guard";
import { message, page } from "../web/page";
import { passedAccess } from "./access";
import { isAdmin } from "./who";

/** A session signed in longer ago than this is not an admin session. */
export const ADMIN_SIGN_IN_SECONDS = 12 * 60 * 60;

export const adminOnly = createMiddleware<AppEnv>(async (c, next) => {
  const signed = await sessionOf(c);
  const limited = await overLimit(c, signed ? `account:${signed.owner.id}` : addressKey(c));
  if (limited) return limited;
  if (!(await passedAccess(c.env, c.req.raw))) return c.notFound();
  if (!signed || signed.owner.status !== "active" || !isAdmin(c.env, signed.owner.email)) return c.notFound();
  if (nowSeconds() - signed.session.signedInAt >= ADMIN_SIGN_IN_SECONDS) {
    return page(
      c,
      "Sign in again",
      html`<section class="narrow card"><h1>Sign in again</h1>
<p>The admin pages ask for a sign-in less than 12 hours old.</p>
<form method="post" action="/logout"><button class="primary wide">Sign out, then sign in</button></form></section>`,
      { status: 403, app: "account", data: { account: signed.owner.id } },
    );
  }
  if (changes(c.req.method) && !sameOrigin(c)) {
    return message(c, "Not accepted", "That form did not come from this site. Open the page again.", 403);
  }
  await withSession(c, signed, next);
});
