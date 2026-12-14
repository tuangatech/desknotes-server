// src/web/public.ts
// Accepting an invitation, signing in and signing out (spec 4.1 and 9.1).

import { Hono } from "hono";
import { html } from "hono/html";
import { CLEARED_COOKIE, sessionCookie } from "../auth/session";
import { accountKeyFrom, hashSecret, inviteCodeFrom, newAccountKey } from "../auth/token";
import { findKey } from "../db/accounts";
import { acceptInvite } from "../db/invites";
import type { AppEnv } from "../http/env";
import { sessionOf } from "../http/session";
import { formOf, openToAll } from "./guard";
import { message, page, redirect } from "./page";

/** The page that shows a new account key, once. */
export function keyPage(key: string, cookie: string) {
  return page(
    "Your account key",
    html`<p>Save it in a password manager now. It is shown this once, and it is how you sign in.</p>
<p class="secret"><code>${key}</code></p>
<p><a href="/account">Continue to your account</a></p>`,
    { cookie },
  );
}

/** The sign-in form. */
function signInPage(error?: string, status = 200) {
  return page(
    "Sign in",
    html`${error ? html`<p class="error" role="alert">${error}</p>` : ""}
<form method="post" action="/signin">
<label>Account key <input type="password" name="key" autocomplete="current-password" required></label>
<button>Sign in</button>
</form>
<p>Accounts are by invitation. Lost your key? Ask the person who invited you for a new link.</p>`,
    { status },
  );
}

const usedUp = () =>
  message("This link does not work", "It has been used, replaced or has expired. Ask for a new one.", 400, [
    "/signin",
    "Sign in",
  ]);

export const publicPages = new Hono<AppEnv>();

// The code is after the "#", which the browser does not send: the script puts it in the form.
publicPages.get("/invite", openToAll, () =>
  page(
    "Accept your invitation",
    html`<p>Accepting gives you an account key for signing in here. Save it: it is shown once.</p>
<p>Pressing Accept means that you accept the Terms and the Privacy Policy.</p>
<form method="post" action="/invite">
<input type="hidden" name="code">
<button disabled>Accept</button>
</form>
<p class="error" role="alert" hidden>This address has no invitation code. Open the whole link you were sent.</p>
<noscript><p class="error">This page needs JavaScript.</p></noscript>`,
    { script: "/invite.js" },
  ),
);

publicPages.post("/invite", openToAll, async (c) => {
  const code = inviteCodeFrom((await formOf(c)).get("code") ?? "");
  if (!code) return usedUp();
  const key = newAccountKey();
  const account = await acceptInvite(c.env.DB, await hashSecret(code), await hashSecret(key));
  if (!account) return usedUp();
  return keyPage(key, await sessionCookie(c.env.SESSION_SECRET, account.id, account.session_version));
});

publicPages.get("/signin", openToAll, async (c) => ((await sessionOf(c)) ? redirect("/account") : signInPage()));

publicPages.post("/signin", openToAll, async (c) => {
  const key = accountKeyFrom((await formOf(c)).get("key") ?? "");
  const account = key ? await findKey(c.env.DB, await hashSecret(key)) : null;
  if (!account) return signInPage("That key was not accepted.", 401);
  return redirect("/account", await sessionCookie(c.env.SESSION_SECRET, account.id, account.session_version));
});

publicPages.post("/logout", openToAll, () => redirect("/signin", CLEARED_COOKIE));
