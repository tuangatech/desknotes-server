// src/api/poll.ts
// How often clients are to ask (spec 8.2): often only while another device is in use.

import type { PresenceRow } from "../db/presence";
import { fromSql } from "../db/time";
import type { Settings } from "../settings";

const IN_USE_MS = 10 * 60 * 1000;

/** The value of X-Poll-Seconds. A client without an id is told the short wait. */
export function pollSeconds(
  presence: readonly PresenceRow[],
  client: string | null,
  settings: Pick<Settings, "poll_busy_seconds" | "poll_quiet_seconds">,
  now: Date,
): number {
  const busy =
    client === null ||
    presence.some((row) => row.client !== client && now.getTime() - fromSql(row.active_at).getTime() < IN_USE_MS);
  return busy ? settings.poll_busy_seconds : settings.poll_quiet_seconds;
}
