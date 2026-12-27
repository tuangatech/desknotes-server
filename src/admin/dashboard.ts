// The dashboard (spec 10.1): is the service healthy, and is it growing.

import type { Context } from "hono";
import { html } from "hono/html";
import { noteCipher } from "../db/crypto";
import { dashboard, type Dashboard } from "../db/admin";
import { fromSql } from "../db/time";
import type { AppEnv } from "../http/env";
import { countOlder, REENCRYPT_ROWS } from "../jobs/reencrypt";
import { MB } from "../settings";
import { systemName } from "../web/account";
import { size, time, type Html } from "../web/page";
import { adminPage, badge, table } from "./view";

const DAY_MS = 24 * 60 * 60 * 1000;

interface Check {
  name: string;
  value: Html | string;
  state: "fine" | "warning" | "problem";
  action: string;
}

/** The health lines of the page. */
export function checks(
  { databaseBytes, lastDailyJob, olderRows = null }: Pick<Dashboard, "databaseBytes" | "lastDailyJob"> & { olderRows?: number | null },
  now: Date,
): Check[] {
  const age = lastDailyJob === null ? null : now.getTime() - fromSql(lastDailyJob).getTime();
  return [
    {
      name: "Database size",
      value: `${size(databaseBytes)} of 500 MB`,
      state: databaseBytes > 450 * MB ? "problem" : databaseBytes > 350 * MB ? "warning" : "fine",
      action: "Lower the storage limits, or move to Workers Paid.",
    },
    {
      name: "Last daily job",
      value: lastDailyJob === null ? "not run yet" : time(lastDailyJob),
      // Never run is a warning: the database may only just have been made.
      state: age === null ? "warning" : age > 7 * DAY_MS ? "problem" : age > 2 * DAY_MS ? "warning" : "fine",
      action: "Check the Cron Trigger.",
    },
    // Null while only key 1 exists: nothing can be under an older one.
    ...(olderRows === null
      ? []
      : [
          {
            name: "Rows under an older note key",
            value: olderRows === 0 ? "none: the older keys can be removed" : String(olderRows),
            state: olderRows === 0 ? "fine" : "warning",
            // A lower bound: a run also stops at 40 000 characters, so big notes take longer.
            action: `At ${REENCRYPT_ROWS} rows a day this takes at least ${Math.ceil(olderRows / REENCRYPT_ROWS)} days. Keep the older keys until it reads 0.`,
          } satisfies Check,
        ]),
  ];
}

const LOOK = { fine: "ok", warning: "warn", problem: "bad" } as const;

const stat = (name: string, value: string | number, note: string) =>
  html`<div class="card stat"><span class="soft small">${name}</span><strong>${value}</strong><span class="soft small">${note}</span></div>`;

const regions = new Intl.DisplayNames(["en"], { type: "region" });

/** "US" as "United States". Cloudflare also sends codes that are no country, which stay as they are. */
export const countryName = (code: string): string => (/^[A-Z]{2}$/.test(code) ? (regions.of(code) ?? code) : code);

export async function dashboardPage(c: Context<AppEnv>) {
  const data = await dashboard(c.env.DB);
  const newest = noteCipher(c.env).newestKey();
  const olderRows = newest > 1 ? await countOlder(c.env.DB, newest) : null;
  const { totals, states, systems, places, largest } = data;
  const accounts = states.reduce((sum, { n }) => sum + n, 0);
  const computers = systems.reduce((sum, { n }) => sum + n, 0);
  const bySystem = (name: string) => systems.filter((row) => row.system === name).reduce((sum, { n }) => sum + n, 0);

  // A token has no system until a computer first uses it.
  const unused = systems.filter((row) => !row.system).reduce((sum, { n }) => sum + n, 0);
  const onSystems = `${bySystem("windows")} Windows · ${bySystem("mac")} Mac${unused ? ` · ${unused} not used yet` : ""}`;

  return adminPage(
    c,
    "Dashboard",
    "/admin",
    html`<h1 class="sr">Dashboard</h1>
<section class="card"><h2>Health</h2>
<ul class="rows">${checks({ ...data, olderRows }, new Date()).map(
      (check) => html`<li class="health">${badge(check.state, LOOK[check.state])}
<span><strong>${check.name}</strong>${check.state === "fine" ? "" : html`<br><span class="soft small">${check.action}</span>`}</span>
<span class="soft">${check.value}</span></li>`,
    )}</ul></section>
<div class="grid three">
${stat("Accounts", accounts, states.map(({ status, n }) => `${n} ${status}`).join(" · "))}
${stat("New accounts", totals.new7, `in 7 days · ${totals.new30} in 30 days`)}
${stat("Active today", totals.active1, `${totals.active7} in 7 days · ${totals.active30} in 30 days`)}
${stat("Computers", computers, onSystems)}
${stat("Notes", totals.notes, `${totals.focus} Focus · ${totals.reminders} Reminder`)}
${stat("Storage used", size(totals.bytes), "notes and backups")}
</div>
<div class="grid three top-aligned">
<section class="card">${table(
      ["Country", "Region", "Accounts"],
      places.map(({ country, region, n }) => [country ? countryName(country) : "Unknown", region ?? "", n]),
      [2],
    )}</section>
<section class="card">${table(
      ["App version", "Computers"],
      systems.map(({ system, app_version, n }) => [
        system ? `${app_version ?? "?"} · ${systemName(system)}` : systemName(system),
        n,
      ]),
      [1],
    )}</section>
<section class="card">${table(
      ["Most storage", "Used"],
      largest.map(({ id, email, bytes }) => [html`<a href="/admin/accounts/${id}">${email}</a>`, size(bytes)]),
      [1],
    )}</section>
</div>
<p class="soft small">Free plan, each day: 100 000 requests · 100 000 rows written · 5 million rows read. Compare in the
<a href="https://dash.cloudflare.com/">Cloudflare dashboard ↗</a></p>`,
  );
}
