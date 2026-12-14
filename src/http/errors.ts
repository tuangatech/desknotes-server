// src/http/errors.ts
// Every thrown error, database quota errors included, becomes a 503. Never a 4xx: the app keeps the
// text and retries on 5xx, but gives up on most 4xx (spec 7.3).

import { json } from "./json";

/** Logs what went wrong. Messages here come from D1, Web Crypto or this code, not from a request. */
export function logError(error: unknown): void {
  console.error(error instanceof Error ? `${error.name}: ${error.message.slice(0, 200)}` : "unknown error");
}

/** The reply to a request that failed. */
export function serverError(error: unknown): Response {
  logError(error);
  return json({ error: "server error" }, 503);
}
