// src/http/session.ts
// The session cookie of a request: who it signs in, and what a signed-in request leaves behind.

import type { Context, Next } from "hono";
import { accountIdFromCredential } from "../auth/account-id";
import { cookieValue, needsRenewal, openSession, sessionCookie, type Session } from "../auth/session";
import { findAccount, noteVisit, type Account } from "../db/accounts";
import { locationOf } from "./client";
import type { AppEnv } from "./env";
import { logError } from "./errors";

export interface SignedIn {
  session: Session;
  owner: Account;
}

/** The session this request is signed in with, or null. */
export async function sessionOf(c: Context<AppEnv>): Promise<SignedIn | null> {
  const value = cookieValue(c.req.header("Cookie"));
  const session = value ? await openSession(c.env.SESSION_SECRET, value) : null;
  if (!session) return null;
  const owner = await findAccount(c.env.DB, session.account, session.signedInAt);
  // Signing out everywhere and a new key raise the version, which ends older cookies.
  if (!owner || owner.status === "invited" || owner.session_version !== session.version) return null;
  return { session, owner };
}

/** Sets the account, runs the handler, and keeps a session in use signed in. */
export async function withSession(c: Context<AppEnv>, signed: SignedIn, next: Next): Promise<void> {
  const { session, owner } = signed;
  c.set("account", accountIdFromCredential(owner.id));
  c.set("session", signed);
  try {
    await noteVisit(c.env.DB, owner, locationOf(c.req.raw));
  } catch (error) {
    // A record of use must not stop reading when the day's writes are used up.
    logError(error);
  }
  await next();
  // A reply that sets the cookie itself (signing out, a new key) is left alone.
  if (needsRenewal(session) && !c.res.headers.has("Set-Cookie")) {
    c.res.headers.append(
      "Set-Cookie",
      await sessionCookie(c.env.SESSION_SECRET, owner.id, session.version, session.signedInAt),
    );
  }
}
