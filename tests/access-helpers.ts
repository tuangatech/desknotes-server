// tests/access-helpers.ts
// A stand-in for Cloudflare Access: a key pair of the test run, its public half served where the team's
// keys would be, and tokens signed as Access signs them.

import { sign } from "hono/utils/jwt/jwt";
import { vi } from "vitest";

export const ACCESS_ENV = { ACCESS_TEAM_DOMAIN: "https://team.cloudflareaccess.test", ACCESS_AUD: "test-audience" };

const RSA = { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" };

const pair = (await crypto.subtle.generateKey(RSA, true, ["sign", "verify"])) as CryptoKeyPair;
const jwk = async (key: CryptoKey) => ({ ...((await crypto.subtle.exportKey("jwk", key)) as JsonWebKey), kid: "test", alg: "RS256" });
const signing = await jwk(pair.privateKey);
const certs = { keys: [await jwk(pair.publicKey)] };

const realFetch = globalThis.fetch;
vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) =>
  String(input) === `${ACCESS_ENV.ACCESS_TEAM_DOMAIN}/cdn-cgi/access/certs`
    ? Promise.resolve(Response.json(certs))
    : realFetch(input, init),
);

/** A token Access would send, with these claims changed. */
export function accessToken(claims: Record<string, unknown> = {}): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  return sign(
    { iss: ACCESS_ENV.ACCESS_TEAM_DOMAIN, aud: [ACCESS_ENV.ACCESS_AUD], exp: now + 600, ...claims },
    signing as Parameters<typeof sign>[1],
    "RS256",
  );
}
