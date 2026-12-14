// src/auth/token.ts
// Secrets a person or computer holds (spec 4.2): computer tokens ("dn_"), account keys ("dnk_") and
// invitation codes, each 32 random bytes in base64url. Only the hash is stored.

const TOKEN = /^Bearer (dn_[A-Za-z0-9_-]{43})$/;
const ACCOUNT_KEY = /^dnk_[A-Za-z0-9_-]{43}$/;
const INVITE_CODE = /^[A-Za-z0-9_-]{43}$/;

/** 32 random bytes in base64url. */
function random(): string {
  return crypto.getRandomValues(new Uint8Array(32)).toBase64({ alphabet: "base64url", omitPadding: true });
}

export const newToken = (): string => `dn_${random()}`;
export const newAccountKey = (): string => `dnk_${random()}`;

/** The token in an Authorization header, or null when there is none of the right form. */
export function bearerToken(header: string | undefined): string | null {
  return header?.match(TOKEN)?.[1] ?? null;
}

/** A pasted account key, or null when it does not look like one. A token does not. */
export function accountKeyFrom(input: string): string | null {
  const key = input.trim();
  return ACCOUNT_KEY.test(key) ? key : null;
}

/** An invitation code, or null when it does not look like one. */
export function inviteCodeFrom(input: string): string | null {
  return INVITE_CODE.test(input) ? input : null;
}

/** SHA-256 in hex: what is stored and looked up. */
export async function hashSecret(secret: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret));
  return new Uint8Array(digest).toHex();
}
