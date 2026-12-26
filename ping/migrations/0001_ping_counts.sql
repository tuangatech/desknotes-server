-- Daily totals only: no row per request, and nothing about who sent it.
CREATE TABLE ping_counts (
  day         TEXT    NOT NULL,  -- the server's date in UTC, YYYY-MM-DD
  scene       TEXT    NOT NULL,
  app         TEXT    NOT NULL,
  os          TEXT    NOT NULL,
  mode        TEXT    NOT NULL,
  country     TEXT    NOT NULL,  -- two letters (ISO 3166-1), 'XX' when unknown
  pings       INTEGER NOT NULL DEFAULT 0,
  month_first INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, scene, app, os, mode, country)
);
