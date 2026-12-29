// ping/src/ping.ts
// What a ping may hold. The address is public, so anything else is refused.

export interface Ping {
  scene: string;
  app: string;
  os: string;
  mode: string;
  firstThisMonth: boolean;
  /** Random, made by the app, new each month. Used only to count an installation once a day. */
  id: string;
}

/** A new scene is added here, and deployed, before the app that sends it is released. */
const SCENES = ["fishtank", "farmhouse", "lake", "other"];
const SYSTEMS = ["win32", "darwin"];
const MODES = ["desktop", "window"];
const FIELDS = ["v", "scene", "app", "os", "mode", "firstThisMonth", "id"];
const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,4}(-[0-9A-Za-z][0-9A-Za-z.-]{0,30})?$/;
/** A version 4 UUID in lower case, as crypto.randomUUID() makes it. */
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const isOneOf = (value: unknown, allowed: string[]): value is string => typeof value === "string" && allowed.includes(value);

/** The ping in a request body, or null when a field is missing, unknown or wrong. */
export function readPing(text: string): Ping | null {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) return null;
  if (Object.keys(body).some((key) => !FIELDS.includes(key))) return null;
  const { v, scene, app, os, mode, firstThisMonth, id } = body as Record<string, unknown>;
  if (v !== 1 || typeof firstThisMonth !== "boolean") return null;
  if (!isOneOf(scene, SCENES) || !isOneOf(os, SYSTEMS) || !isOneOf(mode, MODES)) return null;
  if (typeof app !== "string" || app.length > 40 || !VERSION.test(app)) return null;
  if (typeof id !== "string" || !ID.test(id)) return null;
  return { scene, app, os, mode, firstThisMonth, id };
}

/**
 * Pings taken in one UTC day. A ping writes at most 4 rows (5 for a version new that day) and the daily job
 * deletes its id, so this is about 50 000 of the 100 000 rows written a day that the free plan gives the
 * whole account, Desktop Kit included. Real use is one ping a day for each installation. Past it a ping is
 * answered as before and writes nothing.
 */
export const MAX_PINGS_DAY = 10_000;

/** App versions counted by name in one UTC day; the pings of any further one are counted as "other". */
export const MAX_VERSIONS_DAY = 50;

/** Days the count of a day's pings is kept, so that the admin page can say on which days counting stopped. */
export const CAP_KEPT_DAYS = 30;
