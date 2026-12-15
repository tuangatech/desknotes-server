// Accepting an invitation, signing in and signing out (spec 4.1 and 9.1).

import { Hono, type Context } from "hono";
import { html } from "hono/html";
import { CLEARED_COOKIE, cookieValue, nowSeconds, openSession, SESSION_SECONDS, sessionCookie } from "../auth/session";
import { accountKeyFrom, hashSecret, inviteCodeFrom, newAccountKey } from "../auth/token";
import { findKey, revokeSession } from "../db/accounts";
import { acceptInvite } from "../db/invites";
import type { AppEnv } from "../http/env";
import { sessionOf } from "../http/session";
import { formOf, openToAll } from "./guard";
import { message, page, redirect } from "./page";

/** The page that shows a new account key, once. */
export function keyPage(c: Context<AppEnv>, key: string, cookie: string, next: [string, string]) {
  return page(
    c,
    "Your account key",
    html`<section class="narrow card">
<h1>Save your account key</h1>
<p class="soft">It is how you sign in, and it is shown only now.</p>
<p class="secret"><code id="secret">${key}</code></p>
<button type="button" class="primary wide" data-copy="secret" hidden>Copy key</button>
<p class="soft small">Save it in a password manager before you go on.</p>
<a class="button wide" href="${next[0]}">${next[1]}</a>
</section>`,
    { cookie, app: "account", layout: "auth" },
  );
}

/** The sign-in form. */
function signInPage(c: Context<AppEnv>, error?: string, status = 200) {
  return page(
    c,
    "Sign in",
    html`<section class="narrow card">
<h1>Sign in</h1>
${error ? html`<p class="error" role="alert">${error}</p>` : ""}
<form method="post" action="/signin">
<label>Account key <span class="reveal"><input id="key" type="password" name="key" autocomplete="current-password" placeholder="Paste your key" required>
<button type="button" data-show="key" aria-pressed="false" hidden>Show</button></span></label>
<button class="primary wide">Sign in</button>
</form>
<p class="soft small">Accounts are by invitation. Lost your key? Ask the person who invited you for a new link.</p>
</section>`,
    { status, layout: "auth", script: "/signin.js" },
  );
}

const usedUp = (c: Context<AppEnv>) =>
  message(c, "This link does not work", "It has been used, replaced or has expired. Ask for a new one.", 400, [
    "/signin",
    "Sign in",
  ]);

export const publicPages = new Hono<AppEnv>();

// The code is after the "#", which the browser does not send: the script puts it in the form.
publicPages.get("/invite", openToAll, (c) =>
  page(
    c,
    "Accept your invitation",
    html`<section class="narrow card">
<h1>You are invited</h1>
<p>Accepting gives you an account key for signing in here. It is shown once, so have your password manager ready.</p>
<p class="soft small">By pressing Accept you agree to the <a href="/terms" target="_blank">Terms</a> and the
<a href="/privacy" target="_blank">Privacy Policy</a>.</p>
<form method="post" action="/invite">
<input type="hidden" name="code">
<button class="primary wide big" disabled>Accept</button>
</form>
<p class="error" role="alert" hidden>This address has no invitation code. Open the whole link you were sent.</p>
<noscript><p class="error">This page needs JavaScript.</p></noscript>
</section>`,
    { script: "/invite.js", layout: "auth" },
  ),
);

publicPages.post("/invite", openToAll, async (c) => {
  const code = inviteCodeFrom((await formOf(c)).get("code") ?? "");
  if (!code) return usedUp(c);
  const key = newAccountKey();
  const account = await acceptInvite(c.env.DB, await hashSecret(code), await hashSecret(key));
  if (!account) return usedUp(c);
  const cookie = await sessionCookie(c.env.SESSION_SECRET, account.id, account.session_version);
  return keyPage(c, key, cookie, ["/notes", "I saved it, continue"]);
});

publicPages.get("/signin", openToAll, async (c) => ((await sessionOf(c)) ? redirect("/notes") : signInPage(c)));

publicPages.post("/signin", openToAll, async (c) => {
  const key = accountKeyFrom((await formOf(c)).get("key") ?? "");
  const account = key ? await findKey(c.env.DB, await hashSecret(key)) : null;
  if (!account) return signInPage(c, "That key was not accepted.", 401);
  return redirect("/notes", await sessionCookie(c.env.SESSION_SECRET, account.id, account.session_version));
});

// Signing out ends this sign-in on the server too (design 4.2): a copy of the cookie stops working.
// A cookie that is not ours, or has expired, has nothing to end.
publicPages.post("/logout", openToAll, async (c) => {
  const value = cookieValue(c.req.header("Cookie"));
  const session = value ? await openSession(c.env.SESSION_SECRET, value) : null;
  if (session) await revokeSession(c.env.DB, session.account, session.signedInAt, nowSeconds() + SESSION_SECONDS);
  return redirect("/signin", CLEARED_COOKIE);
});
