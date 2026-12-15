// src/http/headers.ts
// Headers on every reply of the Worker (design 8.3). Static files get theirs from public/_headers,
// which must say the same.

import { createMiddleware } from "hono/factory";
import type { AppEnv } from "./env";

export const SECURITY_HEADERS = {
  "Content-Security-Policy":
    "default-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'",
  "Strict-Transport-Security": "max-age=31536000",
  "X-Content-Type-Options": "nosniff",
  // Not no-referrer: under it a browser sends "Origin: null" with a form post.
  "Referrer-Policy": "same-origin",
};

export const securityHeaders = createMiddleware<AppEnv>(async (c, next) => {
  await next();
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) c.res.headers.set(name, value);
  const nonce = c.get("styleNonce");
  if (nonce) {
    const policy = `${SECURITY_HEADERS["Content-Security-Policy"]}; style-src 'self' 'nonce-${nonce}'`;
    c.res.headers.set("Content-Security-Policy", policy);
  }
  // Nothing the Worker answers may be kept by a cache: most of it is personal.
  if (!c.res.headers.has("Cache-Control")) c.res.headers.set("Cache-Control", "no-store");
});
