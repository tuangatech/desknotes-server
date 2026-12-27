// The admin page of the usage ping's counts (spec 10.4).

import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { ceilingNotice, figures, niceMax, ranges, usageQuery } from "../src/admin/usage";
import { pingData } from "../src/db/ping";
import { MAX_PINGS_DAY } from "../ping/src/ping";
import { browse, newAccount, signInAs } from "./helpers";

const NOW = new Date("2026-03-10T12:00:00Z");
const NONE = { scene: null, os: null, country: null };

async function counted(day: string, more: Partial<Record<"scene" | "app" | "os" | "mode" | "country", string>> & { pings?: number; first?: number } = {}) {
  const { scene = "lake", app = "0.4.1", os = "win32", mode = "desktop", country = "US", pings = 1, first = 0 } = more;
  await env.PING_DB.prepare("INSERT INTO ping_counts VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)")
    .bind(day, scene, app, os, mode, country, pings, first)
    .run();
}

const read = (filter: Parameters<typeof pingData>[1] = NONE, now = NOW, period: "30" | "12m" = "30") => {
  const { windows, table, chart } = ranges(period, now);
  return pingData(env.PING_DB, filter, windows, table, chart).then((data) => ({ data, windows }));
};

async function newAdmin(): Promise<string> {
  const { id } = await newAccount();
  await env.DB.prepare("UPDATE accounts SET email = 'admin@example.com' WHERE id = ?1").bind(id).run();
  return id;
}

/** The one admin: the address is in the test's ADMIN_EMAILS. */
async function adminCookie(): Promise<string> {
  const id =
    (await env.DB.prepare("SELECT id FROM accounts WHERE email = 'admin@example.com'").first<string>("id")) ??
    (await newAdmin());
  return signInAs(id);
}

beforeEach(() => env.PING_DB.batch([env.PING_DB.prepare("DELETE FROM ping_counts"), env.PING_DB.prepare("DELETE FROM ping_cap")]));

describe("the filters", () => {
  it("keeps the offered values and leaves out the rest", () => {
    expect(usageQuery({})).toEqual({ period: "30", ...NONE });
    expect(usageQuery({ period: "12m", scene: "lake", os: "darwin", country: "DE" })).toEqual({
      period: "12m",
      scene: "lake",
      os: "darwin",
      country: "DE",
    });
    expect(usageQuery({ period: "8", scene: "toString", os: "linux", country: "usa" })).toEqual({ period: "30", ...NONE });
  });

  it("counts whole days up to yesterday, and months from the first of the eleventh before", () => {
    expect(ranges("7", NOW).table).toEqual({ from: "2026-03-03", to: "2026-03-09" });
    expect(ranges("12m", NOW).chart).toEqual({ from: "2025-04-01", to: "2026-03-10", byMonth: true });
  });
});

describe("the figures", () => {
  it("adds up yesterday, two weeks and this month, under the filters", async () => {
    await counted("2026-02-20", { pings: 70 });
    await counted("2026-02-28", { pings: 7 });
    await counted("2026-03-05", { pings: 14, first: 10 });
    await counted("2026-03-09", { pings: 7, first: 2 });
    await counted("2026-03-09", { country: "DE", pings: 3, first: 3 });
    await counted("2026-03-10", { pings: 5, first: 1 });
    const { data, windows } = await read();
    expect(data.totals).toEqual({ today: 5, yesterday: 10, week: 24, previous: 7, installs: 16, monthPings: 24 });
    // 9 complete days of March, 16 installations.
    expect(figures(data, windows, false)).toEqual({ week: 24 / 7, change: 243, dailyUse: 17 });
    expect(figures(data, windows, true).dailyUse).toBeNull();
    expect((await read({ ...NONE, country: "DE" })).data.totals).toMatchObject({ yesterday: 3, week: 3, installs: 3 });
    expect(data.countries).toEqual(["DE", "US"]);
    expect(data.places).toEqual([{ name: "US", pings: 98 }, { name: "DE", pings: 3 }]);
    expect(data.systems).toEqual([{ name: "win32 desktop", pings: 101 }]);
  });

  it("does not average a new service over days before it began", async () => {
    await counted("2026-03-08", { pings: 4, first: 4 });
    await counted("2026-03-09", { pings: 2 });
    const { data, windows } = await read();
    expect(figures(data, windows, false)).toMatchObject({ week: 3, change: null });
  });

  it("has nothing to work out from an empty table", async () => {
    const { data, windows } = await read();
    expect(data.totals).toEqual({ today: 0, yesterday: 0, week: 0, previous: 0, installs: 0, monthPings: 0 });
    expect(figures(data, windows, false)).toEqual({ week: null, change: null, dailyUse: null });
  });

  it("draws months of installations for a year", async () => {
    await counted("2026-02-01", { pings: 9, first: 4 });
    await counted("2026-03-10", { pings: 9, first: 2 });
    const { data } = await read(NONE, NOW, "12m");
    expect(data.bars).toEqual([
      { at: "2026-02", scene: "lake", pings: 9, installs: 4 },
      { at: "2026-03", scene: "lake", pings: 9, installs: 2 },
    ]);
  });

  it("puts a round number at the top of the chart", () => {
    expect([0, 4, 5, 11, 23, 180, 1001].map(niceMax)).toEqual([4, 4, 5, 20, 50, 200, 2000]);
  });
});

describe("/admin/usage", () => {
  const yesterday = () => new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

  it("shows the counts to an admin, with no inline style", async () => {
    await counted(yesterday(), { pings: 6, first: 6 });
    const reply = await browse(await adminCookie(), "GET", "/admin/usage?scene=lake");
    expect(reply.status).toBe(200);
    const text = await reply.text();
    expect(text).toContain("Active yesterday");
    expect(text).toContain('class="scene-lake"');
    expect(text).toContain("United States");
    expect(text).toContain("/admin/usage.csv?period=30&amp;scene=lake");
    expect(text).not.toContain("style=");
  });

  it("gives the rows as CSV", async () => {
    await counted(yesterday(), { pings: 6, first: 2 });
    const reply = await browse(await adminCookie(), "GET", "/admin/usage.csv?period=7");
    expect(reply.headers.get("Content-Type")).toBe("text/csv; charset=utf-8");
    expect(await reply.text()).toBe(`day,scene,app,os,mode,country,pings,month_first\r\n${yesterday()},lake,0.4.1,win32,desktop,US,6,2\r\n`);
  });

  it("is not there for anyone else", async () => {
    const user = await newAccount();
    const cookie = await signInAs(user.id);
    for (const path of ["/admin/usage", "/admin/usage.csv"]) expect((await browse(cookie, "GET", path)).status).toBe(404);
  });

  it("says so when the counts cannot be read, without failing", async () => {
    const broken = { prepare: () => { throw new Error("no such database"); } } as unknown as D1Database;
    const reply = await browse(await adminCookie(), "GET", "/admin/usage", { env: { PING_DB: broken } });
    expect(reply.status).toBe(200);
    expect(await reply.text()).toContain("The usage counts cannot be read.");
  });
});

describe("the daily ceiling", () => {
  const cap = (day: string, pings: number) =>
    env.PING_DB.prepare("INSERT INTO ping_cap (day, pings) VALUES (?1, ?2)").bind(day, pings).run();

  it("lists the days of the window that reached it, and no others", async () => {
    await cap("2026-03-01", MAX_PINGS_DAY);
    await cap("2026-03-02", MAX_PINGS_DAY - 1);
    await cap("2026-03-10", MAX_PINGS_DAY);
    await cap("2026-01-01", MAX_PINGS_DAY);
    expect((await read()).data.ceiling).toEqual(["2026-03-01", "2026-03-10"]);
  });

  it("is not changed by the filters", async () => {
    await cap("2026-03-05", MAX_PINGS_DAY);
    expect((await read({ scene: "lake", os: "darwin", country: "FR" })).data.ceiling).toEqual(["2026-03-05"]);
  });

  it("is said above the figures, and not at all when nothing was reached", async () => {
    expect(ceilingNotice([])).toBe("");
    const notice = String(ceilingNotice(["2026-03-05", "2026-03-06"]));
    expect(notice).toContain("2026-03-05, 2026-03-06");
    expect(notice).toContain("those days");
    expect(String(ceilingNotice(["2026-03-05"]))).toContain("that day");
  });

  it("shows on the page for the day it happened", async () => {
    const cookie = await adminCookie();
    const today = new Date().toISOString().slice(0, 10);
    expect(await (await browse(cookie, "GET", "/admin/usage")).text()).not.toContain("Counting stopped");
    await cap(today, MAX_PINGS_DAY);
    expect(await (await browse(cookie, "GET", "/admin/usage")).text()).toContain(`Counting stopped at 10,000 pings on ${today}`);
  });
});
