// src/auth/token.ts
// Computer tokens: "dn_" and 32 random bytes in base64url (spec 4.2). Only the hash is stored.

const TOKEN = /^Bearer (dn_[A-Za-z0-9_-]{43})$/;

/** The token in an Authorization header, or null when there is none of the right form. */
export function bearerToken(header: string | undefined): string | null {
  return header?.match(TOKEN)?.[1] ?? null;
}

/** SHA-256 in hex: what is stored and looked up. */
export async function hashSecret(secret: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret));
  return new Uint8Array(digest).toHex();
}
