-- Sign-ins ended by Sign out (design 4.2). The cookie holds the time of sign-in and keeps it when
-- it is renewed, so one row ends the cookie and every renewal of it. expires_at is when the row is
-- no longer needed; the daily job removes it then. It goes with the account.
CREATE TABLE revoked_sessions (
    account_id    TEXT    NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    signed_in_at  INTEGER NOT NULL,
    expires_at    INTEGER NOT NULL,
    PRIMARY KEY (account_id, signed_in_at)
) WITHOUT ROWID;
CREATE INDEX revoked_by_expiry ON revoked_sessions (expires_at);
