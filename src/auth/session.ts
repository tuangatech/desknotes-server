// src/auth/session.ts
// The web session: a signed cookie, and no session table (design 4.2). The signature says that this
// server made it; whether it still counts is decided against the account's session_version.

export const SESSION_COOKIE = "__Host-session";
export const SESSION_SECONDS = 30 * 24 * 60 * 60;

/** A cookie is made again once it is this old. */
const RENEW_SECONDS = 24 * 60 * 60;
const SECRET_MIN_CHARS = 32;
const ATTRIBUTES = "Path=/; HttpOnly; Secure; SameSite=Lax";

/** The Set-Cookie that signs a browser out. */
export const CLEARED_COOKIE = `${SESSION_COOKIE}=; Max-Age=0; ${ATTRIBUTES}`;

export interface Session {
  account: string;
  /** Must match the account's session_version. */
  version: number;
  /** Names this sign-in, and is what Sign out ends. Random, made when the key or link is used; a renewed cookie keeps it. */
  id: string;
  /** When the key or link was used, in Unix seconds. A renewed cookie keeps it. */
  signedInAt: number;
  expiresAt: number;
}

const FORMAT = /^(v2\.([a-z0-9-]{1,36})\.(\d{1,10})\.(\d{1,12})\.(\d{1,12})\.([A-Za-z0-9_-]{22}))\.([A-Za-z0-9_-]{43})$/;
const encoder = new TextEncoder();

/** A new sign-in's id: 16 random bytes, so that two sign-ins never share one, however close in time. */
export const newSessionId = (): string => crypto.getRandomValues(new Uint8Array(16)).toBase64({ alphabet: "base64url", omitPadding: true });

/** The current moment in Unix seconds. */
export const nowSeconds = (): number => Math.floor(Date.now() / 1000);

// The imported key, by secret. It is the server's, not an account's, so it may stay between requests
// (as the note keys do); a new secret is a new entry.
const imported = new Map<string, Promise<CryptoKey>>();

/** The HMAC key of the session secret. */
function keyOf(secret: string): Promise<CryptoKey> {
  // A missing or short secret is a 503, never a session that is easy to forge.
  if (!secret || secret.length < SECRET_MIN_CHARS) throw new Error("SESSION_SECRET is not set or too short");
  let key = imported.get(secret);
  if (!key) {
    key = crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
      "sign",
      "verify",
    ]);
    imported.set(secret, key);
  }
  return key;
}

/** The cookie's value: the session and its signature. */
export async function sealSession(secret: string, session: Session): Promise<string> {
  const { account, version, signedInAt, expiresAt, id } = session;
  const payload = `v2.${account}.${version}.${signedInAt}.${expiresAt}.${id}`;
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", await keyOf(secret), encoder.encode(payload)));
  return `${payload}.${signature.toBase64({ alphabet: "base64url", omitPadding: true })}`;
}

/** The session a cookie value holds, or null when it is not ours, was changed or has expired. */
export async function openSession(secret: string, value: string): Promise<Session | null> {
  const match = FORMAT.exec(value);
  if (!match) return null;
  const [, payload, account, version, signedInAt, expiresAt, id, signature] = match as unknown as string[];
  const genuine = await crypto.subtle.verify(
    "HMAC",
    await keyOf(secret),
    Uint8Array.fromBase64(signature!, { alphabet: "base64url" }),
    encoder.encode(payload!),
  );
  if (!genuine || Number(expiresAt) <= nowSeconds()) return null;
  return {
    account: account!,
    id: id!,
    version: Number(version),
    signedInAt: Number(signedInAt),
    expiresAt: Number(expiresAt),
  };
}

/** The Set-Cookie that signs a browser in. `carry` is the sign-in's id and time when a session is carried on: a new one is made without it. */
export async function sessionCookie(
  secret: string,
  account: string,
  version: number,
  carry: Pick<Session, "id" | "signedInAt"> = { id: newSessionId(), signedInAt: nowSeconds() },
): Promise<string> {
  const { id, signedInAt } = carry;
  const value = await sealSession(secret, { account, version, id, signedInAt, expiresAt: nowSeconds() + SESSION_SECONDS });
  return `${SESSION_COOKIE}=${value}; Max-Age=${SESSION_SECONDS}; ${ATTRIBUTES}`;
}

/** Whether the cookie is over a day old. */
export function needsRenewal(session: Session): boolean {
  return session.expiresAt - nowSeconds() < SESSION_SECONDS - RENEW_SECONDS;
}

/** The session cookie's value in a Cookie header, or null. */
export function cookieValue(header: string | undefined): string | null {
  for (const part of header?.split(";") ?? []) {
    const [name, ...value] = part.split("=");
    if (name!.trim() === SESSION_COOKIE) return value.join("=").trim() || null;
  }
  return null;
}
