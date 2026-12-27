-- A ceiling on the pings counted in a day. The address is public and the ping has no login, so
-- anyone could send pings, each new id writing rows; D1's free limit of rows written a day is shared
-- by the whole Cloudflare account, DeskNotes included. Past the ceiling a ping writes nothing.
-- One row for the day; the daily job removes earlier days.
CREATE TABLE ping_cap (
  day   TEXT    NOT NULL PRIMARY KEY,  -- the server's date in UTC, YYYY-MM-DD
  pings INTEGER NOT NULL DEFAULT 0     -- pings taken in that day, repeats of an id included
) WITHOUT ROWID;

-- The app versions that have a row of their own that day. The field takes any version-shaped text and
-- totals are kept for good, so without a limit made-up versions would add rows without end.
CREATE TABLE ping_versions (
  day TEXT NOT NULL,
  app TEXT NOT NULL,
  PRIMARY KEY (day, app)
) WITHOUT ROWID;
