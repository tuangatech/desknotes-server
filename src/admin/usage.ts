// The usage of 2ndDesktop (spec 10.4): the daily counts of the usage ping, read from its own
// database. The counts hold no ids, so nothing here is about one installation.

import type { Context } from "hono";
import { html } from "hono/html";
import { MAX_PINGS_DAY } from "../../ping/src/ping";
import { pingData, pingRows, type PingBar, type PingData, type PingFilter, type PingGroup, type PingWindows } from "../db/ping";
import type { AppEnv } from "../http/env";
import { logError } from "../http/errors";
import { type Html } from "../web/page";
import { countryName } from "./dashboard";
import { adminPage, table } from "./view";

const PATH = "/admin/usage";

const PERIODS = { "7": "7 days", "30": "30 days", "90": "90 days", "12m": "12 months" } as const;
type Period = keyof typeof PERIODS;

/** As ping/src/ping.ts lists them. Each scene keeps its colour whatever is filtered out. */
const SCENES: Record<string, string> = { fishtank: "Fishtank", farmhouse: "Farmhouse", lake: "Lake", other: "Other" };
const SYSTEMS: Record<string, string> = { win32: "Windows", darwin: "Mac" };

export interface UsageQuery extends PingFilter {
  period: Period;
}

/** The filters of the address. A value that is not offered is left out. */
export function usageQuery(params: Record<string, string | undefined>): UsageQuery {
  const pick = (value: string | undefined, known: object) => (value && Object.hasOwn(known, value) ? value : null);
  return {
    period: (pick(params["period"], PERIODS) ?? "30") as Period,
    scene: pick(params["scene"], SCENES),
    os: pick(params["os"], SYSTEMS),
    country: /^[A-Z]{2}$/.test(params["country"] ?? "") ? params["country"]! : null,
  };
}

const DAY_MS = 24 * 60 * 60 * 1000;
const dayOf = (at: Date): string => at.toISOString().slice(0, 10);
const addDays = (day: string, n: number): string => dayOf(new Date(Date.parse(day) + n * DAY_MS));
/** Days from the first to the last, both counted. 0 when the last is before the first. */
const daysBetween = (from: string, to: string): number => Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS) + 1);
const later = (a: string, b: string): string => (a > b ? a : b);

/** The days of a page: days are whole UTC days, and today is not one of them yet. */
export function ranges(period: Period, now: Date) {
  const today = dayOf(now);
  const yesterday = addDays(today, -1);
  const windows: PingWindows = {
    today,
    yesterday,
    weekFrom: addDays(today, -7),
    previousFrom: addDays(today, -14),
    previousTo: addDays(today, -8),
    monthFrom: `${today.slice(0, 7)}-01`,
  };
  const byMonth = period === "12m";
  const from = byMonth
    ? dayOf(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 11, 1)))
    : addDays(today, -Number(period));
  // Months are of installations, so the running one already counts.
  return { windows, table: { from, to: yesterday }, chart: { from, to: byMonth ? today : yesterday, byMonth } };
}

/** The figures at the top. Null where there is nothing to work one out from. */
export function figures({ totals, firstDay }: PingData, windows: PingWindows, sceneFiltered: boolean) {
  // A service a few days old is not averaged over days it did not exist.
  const days = (from: string, to: string) => (firstDay ? daysBetween(later(from, firstDay), to) : 0);
  const weekDays = days(windows.weekFrom, windows.yesterday);
  const monthDays = days(windows.monthFrom, windows.yesterday);
  const week = weekDays ? totals.week / weekDays : null;
  const previous = firstDay && firstDay <= windows.previousFrom ? totals.previous / 7 : null;
  return {
    week,
    change: week !== null && previous ? Math.round((week / previous - 1) * 100) : null,
    // With one scene chosen, installations are those whose first ping of the month showed it: no base for a share.
    dailyUse: !sceneFiltered && monthDays && totals.installs ? Math.round((totals.monthPings / monthDays / totals.installs) * 100) : null,
  };
}

const rounded = (n: number): string => (n >= 10 || Number.isInteger(n) ? String(Math.round(n)) : n.toFixed(1));

/** The top of the scale: 1, 2 or 5 times a power of ten, at least 4. */
export function niceMax(value: number): number {
  if (value <= 4) return 4;
  const step = 10 ** Math.floor(Math.log10(value));
  return [1, 2, 5, 10].map((n) => n * step).find((n) => n >= value)!;
}

const HEIGHT = 200;
const SLOT = 10;

/** Stacked bars by scene. Drawn as SVG: the Content Security Policy refuses inline styles. */
function chart(bars: PingBar[], from: string, to: string, byMonth: boolean): Html {
  const names: string[] = [];
  for (let day = from; day <= to; day = addDays(day, 1)) {
    const at = byMonth ? day.slice(0, 7) : day;
    if (names.at(-1) !== at) names.push(at);
  }
  const value = (bar: PingBar) => (byMonth ? bar.installs : bar.pings);
  const totals = names.map((at) => bars.filter((bar) => bar.at === at).reduce((sum, bar) => sum + value(bar), 0));
  const top = niceMax(Math.max(0, ...totals));
  const unit = byMonth ? "installations" : "active";

  const column = (at: string, index: number) => {
    let y = HEIGHT;
    return Object.entries(SCENES).map(([scene, label]) => {
      const n = bars.filter((bar) => bar.at === at && bar.scene === scene).reduce((sum, bar) => sum + value(bar), 0);
      if (!n) return "";
      const size = (n / top) * HEIGHT;
      y -= size;
      return html`<rect class="scene-${scene}" x="${index * SLOT + 1.5}" y="${y.toFixed(1)}" width="${SLOT - 3}" height="${Math.max(1, size - 1.5).toFixed(1)}"><title>${at} · ${label}: ${n} ${unit}</title></rect>`;
    });
  };

  return html`<ul class="legend">${Object.entries(SCENES).map(([scene, label]) => html`<li><i class="scene-${scene}"></i>${label}</li>`)}</ul>
<div class="plot"><div class="scale small soft"><span>${top}</span><span>${top / 2}</span><span>0</span></div>
<svg viewBox="0 0 ${names.length * SLOT} ${HEIGHT}" preserveAspectRatio="none" role="img" aria-label="${byMonth ? "Installations each month" : "Active each day"}, by scene">
<path class="gridline" d="M0 0.5H${names.length * SLOT}M0 ${HEIGHT / 2}H${names.length * SLOT}M0 ${HEIGHT - 0.5}H${names.length * SLOT}"/>
${names.map(column)}
</svg></div>
<div class="axis small soft"><span>${names[0]}</span><span>${names.at(-1)}</span></div>`;
}

function breakdown(title: string, groups: PingGroup[], label: (name: string) => string, days: number): Html {
  const all = groups.reduce((sum, { pings }) => sum + pings, 0);
  return html`<section class="card">${table(
    [title, "Per day", "Share"],
    groups.map(({ name, pings }) => [label(name), rounded(pings / days), `${Math.round((pings / all) * 100)}%`]),
    [1, 2],
  )}</section>`;
}

const option = (value: string, label: string, chosen: string | null) =>
  html`<option value="${value}"${value === (chosen ?? "") ? html` selected` : ""}>${label}</option>`;

function filters(query: UsageQuery, countries: string[]): Html {
  const select = (name: string, label: string, chosen: string | null, options: [string, string][]) =>
    html`<label class="sr" for="${name}">${label}</label><select id="${name}" name="${name}">${options.map(([value, text]) => option(value, text, chosen))}</select>`;
  return html`<form method="get" action="${PATH}" class="filters">
${select("period", "Period", query.period, Object.entries(PERIODS))}
${select("scene", "Scene", query.scene, [["", "All scenes"], ...Object.entries(SCENES)])}
${select("os", "System", query.os, [["", "All systems"], ...Object.entries(SYSTEMS)])}
${select("country", "Country", query.country, [["", "All countries"], ...countries.map((code): [string, string] => [code, countryName(code)])])}
<button class="primary">Show</button>
</form>`;
}

const stat = (name: string, value: string | number, note: string) =>
  html`<div class="card stat"><span class="soft small">${name}</span><strong>${value}</strong><span class="soft small">${note}</span></div>`;

/** "/admin/usage.csv?period=30&scene=lake": the filters as they are. */
function csvLink(query: UsageQuery): string {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(query)) if (value) params.set(name, value);
  return `${PATH}.csv?${params}`;
}

/** The days counting stopped: what the figures that include them are missing. Nothing when there were none. */
export function ceilingNotice(days: string[]): Html | "" {
  if (days.length === 0) return "";
  return html`<p class="notice">Counting stopped at ${MAX_PINGS_DAY.toLocaleString("en")} pings on ${days.join(", ")} (UTC). The figures that include ${days.length === 1 ? "that day" : "those days"} are incomplete. If it was not real use, someone is sending pings.</p>`;
}

function body(data: PingData, query: UsageQuery, now: Date): Html {
  const { windows, table: listed, chart: drawn } = ranges(query.period, now);
  const { week, change, dailyUse } = figures(data, windows, query.scene !== null);
  const days = data.firstDay ? Math.max(1, daysBetween(later(listed.from, data.firstDay), listed.to)) : 1;
  const system = (name: string) => {
    const [os = "", mode = ""] = name.split(" ");
    return `${SYSTEMS[os] ?? os} · ${mode}`;
  };

  return html`<h1 class="sr">2ndDesktop usage</h1>
${filters(query, data.countries)}
${ceilingNotice(data.ceiling)}
<div class="grid four">
${stat("Active yesterday", data.totals.yesterday, `today so far: ${data.totals.today}`)}
${stat("Daily average, 7 days", week === null ? "—" : rounded(week), change === null ? "no earlier week to compare" : `${change > 0 ? "+" : ""}${change}% on the 7 days before`)}
${stat("Installations this month", data.totals.installs, query.scene ? "by the scene of their first ping" : "that pinged at least once")}
${stat("Daily use", dailyUse === null ? "—" : `${dailyUse}%`, query.scene ? "not worked out for one scene" : "of this month's installations, on an average day")}
</div>
<section class="card"><h2>${drawn.byMonth ? "Installations each month" : "Active each day"}</h2>
${data.bars.length > 0 ? chart(data.bars, drawn.from, drawn.to, drawn.byMonth) : html`<p class="soft">Nothing in this period.</p>`}</section>
<div class="grid two top-aligned">
${breakdown("Scene", data.scenes, (name) => SCENES[name] ?? name, days)}
${breakdown("Country", data.places, countryName, days)}
${breakdown("App version", data.versions, (name) => name, days)}
${breakdown("System", data.systems, system, days)}
</div>
<p class="soft small">Days are UTC. One installation counts once a day. The counts hold no ids, and an installation whose data was removed counts again.
<a href="${csvLink(query)}">Download CSV</a></p>`;
}

export async function usagePage(c: Context<AppEnv>) {
  const query = usageQuery(c.req.query());
  const now = new Date();
  const { windows, table: listed, chart: drawn } = ranges(query.period, now);
  let content: Html;
  try {
    content = body(await pingData(c.env.PING_DB, query, windows, listed, drawn), query, now);
  } catch (error) {
    // The ping's database is not this Worker's: without it the other admin pages still work.
    logError(error);
    content = html`<h1 class="sr">2ndDesktop usage</h1><p class="error">The usage counts cannot be read.</p>`;
  }
  return adminPage(c, "2ndDesktop", PATH, content);
}

export async function usageCsv(c: Context<AppEnv>) {
  const query = usageQuery(c.req.query());
  const { chart: drawn, windows } = ranges(query.period, new Date());
  const rows = await pingRows(c.env.PING_DB, query, drawn.from, windows.today);
  // No value holds a comma or a quote: the ping Worker takes only listed words, versions and country codes.
  const lines = rows.map((row) => [row.day, row.scene, row.app, row.os, row.mode, row.country, row.pings, row.month_first].join(","));
  return c.body(["day,scene,app,os,mode,country,pings,month_first", ...lines, ""].join("\r\n"), 200, {
    "Content-Type": "text/csv; charset=utf-8",
    "Content-Disposition": `attachment; filename="2nddesktop-usage-${windows.today}.csv"`,
  });
}
