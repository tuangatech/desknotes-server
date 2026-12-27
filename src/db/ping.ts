// The counts of the usage ping, in the database of the ping Worker (ping/). This Worker only reads them.

import { MAX_PINGS_DAY } from "../../ping/src/ping";

/** Which pings to count. A null field takes them all. Days are "YYYY-MM-DD" in UTC. */
export interface PingFilter {
  scene: string | null;
  os: string | null;
  country: string | null;
}

/** The days the figures at the top are made of. */
export interface PingWindows {
  today: string;
  yesterday: string;
  weekFrom: string;
  previousFrom: string;
  previousTo: string;
  monthFrom: string;
}

export interface PingTotals {
  today: number;
  yesterday: number;
  week: number;
  previous: number;
  /** First pings of this month, one for each installation. */
  installs: number;
  /** Pings of this month's days up to yesterday. */
  monthPings: number;
}

export interface PingBar {
  /** A day, or a month as "YYYY-MM". */
  at: string;
  scene: string;
  pings: number;
  installs: number;
}

export interface PingGroup {
  name: string;
  pings: number;
}

export interface PingData {
  /** The first day with any count, or null while there is none. */
  firstDay: string | null;
  /** Days from the table's first to today on which the service stopped counting at its daily ceiling. */
  ceiling: string[];
  countries: string[];
  totals: PingTotals;
  bars: PingBar[];
  scenes: PingGroup[];
  places: PingGroup[];
  versions: PingGroup[];
  systems: PingGroup[];
}

/** Three parameters, always in this order: scene, system, country. */
const matches = (at: number) =>
  `(?${at} IS NULL OR scene = ?${at}) AND (?${at + 1} IS NULL OR os = ?${at + 1}) AND (?${at + 2} IS NULL OR country = ?${at + 2})`;

const values = ({ scene, os, country }: PingFilter) => [scene, os, country] as const;

export async function pingData(
  db: D1Database,
  filter: PingFilter,
  days: PingWindows,
  table: { from: string; to: string },
  chart: { from: string; to: string; byMonth: boolean },
): Promise<PingData> {
  const group = (name: string) =>
    db
      .prepare(
        `SELECT ${name} AS name, sum(pings) AS pings FROM ping_counts
          WHERE day BETWEEN ?1 AND ?2 AND ${matches(3)} GROUP BY 1 ORDER BY 2 DESC, 1`,
      )
      .bind(table.from, table.to, ...values(filter));
  const since = days.monthFrom < days.previousFrom ? days.monthFrom : days.previousFrom;

  const [first, ceiling, countries, totals, bars, scenes, places, versions, systems] = await db.batch([
    db.prepare("SELECT min(day) AS day FROM ping_counts"),
    // Not filtered: the ceiling is of all pings, whatever the page shows.
    db
      .prepare("SELECT day FROM ping_cap WHERE day BETWEEN ?1 AND ?2 AND pings >= ?3 ORDER BY day")
      .bind(table.from, days.today, MAX_PINGS_DAY),
    db.prepare("SELECT DISTINCT country FROM ping_counts ORDER BY country"),
    db
      .prepare(
        `SELECT total(pings) FILTER (WHERE day = ?1) AS today,
                total(pings) FILTER (WHERE day = ?2) AS yesterday,
                total(pings) FILTER (WHERE day BETWEEN ?3 AND ?2) AS week,
                total(pings) FILTER (WHERE day BETWEEN ?4 AND ?5) AS previous,
                total(month_first) FILTER (WHERE day >= ?6) AS installs,
                total(pings) FILTER (WHERE day BETWEEN ?6 AND ?2) AS monthPings
           FROM ping_counts WHERE day >= ?7 AND ${matches(8)}`,
      )
      .bind(days.today, days.yesterday, days.weekFrom, days.previousFrom, days.previousTo, days.monthFrom, since, ...values(filter)),
    db
      .prepare(
        `SELECT substr(day, 1, ?3) AS at, scene, sum(pings) AS pings, sum(month_first) AS installs FROM ping_counts
          WHERE day BETWEEN ?1 AND ?2 AND ${matches(4)} GROUP BY 1, 2`,
      )
      .bind(chart.from, chart.to, chart.byMonth ? 7 : 10, ...values(filter)),
    group("scene"),
    group("country"),
    group("app"),
    group("os || ' ' || mode"),
  ]);

  const rows = <T>(result: D1Result | undefined) => (result?.results ?? []) as T[];
  return {
    firstDay: rows<{ day: string | null }>(first)[0]?.day ?? null,
    ceiling: rows<{ day: string }>(ceiling).map((row) => row.day),
    countries: rows<{ country: string }>(countries).map((row) => row.country),
    totals: rows<PingTotals>(totals)[0]!,
    bars: rows<PingBar>(bars),
    scenes: rows<PingGroup>(scenes),
    places: rows<PingGroup>(places),
    versions: rows<PingGroup>(versions),
    systems: rows<PingGroup>(systems),
  };
}

export interface PingRow {
  day: string;
  scene: string;
  app: string;
  os: string;
  mode: string;
  country: string;
  pings: number;
  month_first: number;
}

/** The stored rows themselves, for the CSV file. */
export async function pingRows(db: D1Database, filter: PingFilter, from: string, to: string): Promise<PingRow[]> {
  const { results } = await db
    .prepare(
      `SELECT day, scene, app, os, mode, country, pings, month_first FROM ping_counts
        WHERE day BETWEEN ?1 AND ?2 AND ${matches(3)} ORDER BY day, scene, app, os, mode, country`,
    )
    .bind(from, to, ...values(filter))
    .all<PingRow>();
  return results;
}
