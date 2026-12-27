-- Sign-out records are kept by a sign-in's own random id, not by the second it was made in (design 4.2).
-- Under the old key (account_id, signed_in_at) a sign-in made in the same second as a sign-out had the
-- same key as the record, and counted as signed out. The cookie format changes too (v1 to v2), so every
-- cookie made before this is refused and its records are of no use: the table is made again, empty.
DROP TABLE revoked_sessions;
CREATE TABLE revoked_sessions (
    account_id  TEXT    NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    session_id  TEXT    NOT NULL,
    expires_at  INTEGER NOT NULL,
    PRIMARY KEY (account_id, session_id)
) WITHOUT ROWID;
CREATE INDEX revoked_by_expiry ON revoked_sessions (expires_at);
