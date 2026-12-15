// src/app.ts
// The routes, and the middleware every request goes through (design 4.1).

import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { adminPages } from "./admin/routes";
import { focus } from "./api/focus";
import { notes } from "./api/notes";
import { ping } from "./db/health";
import type { AppEnv } from "./http/env";
import { serverError } from "./http/errors";
import { securityHeaders } from "./http/headers";
import { json, methodNotAllowed } from "./http/json";
import { logRequest } from "./http/log";
import { MAX_BODY_BYTES } from "./settings";
import { accountPages } from "./web/account";
import { exportData } from "./web/export";
import { notePages } from "./web/notes";
import { publicPages } from "./web/public";
import { sitePages } from "./web/site";

export const app = new Hono<AppEnv>();

app.use("*", logRequest);
app.use("*", securityHeaders);
app.use("*", bodyLimit({ maxSize: MAX_BODY_BYTES, onError: () => json({ error: "request too large" }, 413) }));

app.get("/health", async (c) => {
  await ping(c.env.DB);
  return json({ ok: true });
});
app.all("/health", methodNotAllowed("GET, HEAD"));

app.route("/api/v1/notes", notes);
app.route("/api/v1/focus", focus);
app.route("/", publicPages);
app.route("/", sitePages);
app.route("/notes", notePages);
app.route("/account", accountPages);
app.route("/account/export", exportData);
app.route("/admin", adminPages);

app.notFound(() => json({ error: "not found" }, 404));
app.onError((error) => serverError(error));
