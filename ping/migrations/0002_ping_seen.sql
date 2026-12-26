-- The ids that pinged today, so that one installation is counted once a day. The daily job
-- removes earlier days. An app makes a new random id each month.
CREATE TABLE ping_seen (
  day TEXT NOT NULL,  -- the server's date in UTC, YYYY-MM-DD
  id  TEXT NOT NULL,
  PRIMARY KEY (day, id)
) WITHOUT ROWID;
