// src/http/client.ts
// What a request says about where it comes from and what sent it.

import type { Computer, Location } from "../db/accounts";

const CLIENT_ID = /^[a-z0-9-]{1,36}$/;
const APP = /^DeskNotesCommunity\/([0-9A-Za-z.+-]{1,32})(?: \((windows|mac)[^)]*\))?/i;

/** The X-Client header, or null when it is missing or malformed: never refused (spec 6.1). */
export function clientId(header: string | undefined): string | null {
  return header && CLIENT_ID.test(header) ? header : null;
}

/** The app's version and system, from its User-Agent. */
export function computerFrom(userAgent: string | undefined): Computer {
  const match = userAgent?.match(APP);
  return { appVersion: match?.[1] ?? null, system: match?.[2]?.toLowerCase() ?? null };
}

/** Country, region and city, as Cloudflare worked them out. No IP address (design 4.4). */
export function locationOf(request: Request): Location {
  const cf = request.cf as IncomingRequestCfProperties | undefined;
  return { country: cf?.country ?? null, region: cf?.region ?? null, city: cf?.city ?? null };
}
