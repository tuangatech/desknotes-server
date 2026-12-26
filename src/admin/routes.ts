// The admin pages (spec 10). Every route is behind adminOnly.

import { Hono } from "hono";
import { html } from "hono/html";
import { adminLog } from "../db/admin";
import type { AppEnv } from "../http/env";
import { time } from "../web/page";
import { accountRoutes } from "./accounts";
import { dashboardPage } from "./dashboard";
import { adminOnly } from "./guard";
import { settingsRoutes } from "./settings";
import { usageCsv, usagePage } from "./usage";
import { adminPage, table } from "./view";

export const adminPages = new Hono<AppEnv>();

adminPages.use("*", adminOnly);

adminPages.get("/", dashboardPage);
adminPages.route("/accounts", accountRoutes);
adminPages.route("/settings", settingsRoutes);
adminPages.get("/usage", usagePage);
adminPages.get("/usage.csv", usageCsv);

adminPages.get("/log", async (c) => {
  const lines = await adminLog(c.env.DB);
  return adminPage(
    c,
    "Log",
    "/admin/log",
    html`<h1 class="sr">Log</h1>
<section class="card">${
      lines.length > 0
        ? table(
            ["When", "Admin", "Action", "Account"],
            lines.map((line) => [
              time(line.at),
              line.admin,
              line.action,
              line.account_id
                ? line.email
                  ? html`<a href="/admin/accounts/${line.account_id}">${line.email}</a>`
                  : `removed (${line.account_id})`
                : "—",
            ]),
          )
        : html`<p>Nothing yet.</p>`
    }</section>`,
  );
});
