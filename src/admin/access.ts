// src/admin/access.ts
// The check of Cloudflare Access in front of /admin (design 8.6). Access signs a token for each request
// it lets through; without a good one the Worker refuses, so a policy removed by mistake opens nothing.
// ACCESS_TEAM_DOMAIN (https://<team>.cloudflareaccess.com) and ACCESS_AUD (the application's AUD tag)
// are secrets of each deployment. Without them only a local address gets through.

import { decodeHeader, verifyWithJwks } from "hono/utils/jwt/jwt";
import type { HonoJsonWebKey } from "hono/utils/jwt/jws";

const HEADER = "Cf-Access-Jwt-Assertion";
const LOCAL = new Set(["localhost", "127.0.0.1", "[::1]"]);
/** Access changes its keys every few weeks: an unknown one is fetched, but not more often than this. */
const REFETCH_MS = 60_000;

let kept: { domain: string; keys: HonoJsonWebKey[]; at: number } | null = null;

/** The team's public keys, from memory when they include this one. */
async function keysFor(domain: string, kid: string): Promise<HonoJsonWebKey[]> {
  if (kept?.domain === domain && (kept.keys.some((key) => key.kid === kid) || Date.now() - kept.at < REFETCH_MS)) {
    return kept.keys;
  }
  const response = await fetch(`${domain}/cdn-cgi/access/certs`);
  if (!response.ok) throw new Error("no Access keys");
  const { keys } = await response.json<{ keys: HonoJsonWebKey[] }>();
  kept = { domain, keys, at: Date.now() };
  return keys;
}

/** Says in the log why a request was refused: a name only, never the token or a setting. */
function refused(reason: string): false {
  console.log(JSON.stringify({ access: "refused", reason }));
  return false;
}

/** Whether this request came through Access. */
export async function passedAccess(env: object, request: Request): Promise<boolean> {
  const { ACCESS_TEAM_DOMAIN, ACCESS_AUD } = env as { ACCESS_TEAM_DOMAIN?: string; ACCESS_AUD?: string };
  if (!ACCESS_TEAM_DOMAIN || !ACCESS_AUD) {
    return LOCAL.has(new URL(request.url).hostname) || refused("settings missing");
  }
  const token = request.headers.get(HEADER);
  if (!token) return refused("no token");
  const domain = ACCESS_TEAM_DOMAIN.trim().replace(/\/+$/, "");
  try {
    const { kid } = decodeHeader(token) as { kid?: string };
    if (!kid) return refused("no key id");
    const payload = await verifyWithJwks(token, {
      keys: await keysFor(domain, kid),
      allowedAlgorithms: ["RS256"],
      verification: { iss: domain, aud: ACCESS_AUD.trim() },
    });
    // The verifier checks an expiry only when there is one.
    return typeof payload.exp === "number" || refused("no expiry");
  } catch (error) {
    // The verifier's errors are named for what is wrong: JwtTokenIssuer, JwtTokenAudience and so on.
    return refused(error instanceof Error ? error.name : "unknown");
  }
}
