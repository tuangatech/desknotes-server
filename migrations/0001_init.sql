-- The schema of docs/02-design.md, section 5. Migrations are additive.

CREATE TABLE accounts (
    id                TEXT    PRIMARY KEY,            -- random, not the email
    email             TEXT    NOT NULL UNIQUE,        -- lowercase, set by an admin
    key_hash          TEXT    UNIQUE,                 -- SHA-256 of the account key; NULL while invited
    status            TEXT    NOT NULL DEFAULT 'invited'
                      CHECK (status IN ('invited', 'active', 'suspended', 'deleting')),
    suspended_at      TEXT,                           -- kept while 'deleting', so cancelling cannot lift it
    delete_after      TEXT,                           -- set while 'deleting'
    deleted_by        TEXT    CHECK (deleted_by IN ('user', 'admin')),  -- who asked, while 'deleting'
    writes_today      INTEGER NOT NULL DEFAULT 0,     -- spec 4.4
    writes_day        TEXT,                           -- the UTC day that writes_today counts
    session_version   INTEGER NOT NULL DEFAULT 1,     -- +1 signs out everywhere
    terms_accepted_at TEXT,                           -- NULL while invited
    country           TEXT,                           -- where the latest request came from (4.4)
    region            TEXT,
    city              TEXT,
    created_at        TEXT    NOT NULL DEFAULT (datetime('now')),
    last_seen_at      TEXT    NOT NULL DEFAULT (datetime('now'))   -- written at most hourly
);

CREATE TABLE tokens (
    hash         TEXT PRIMARY KEY,                    -- SHA-256 of the token
    id           TEXT NOT NULL UNIQUE,                -- used to revoke it
    account_id   TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    name         TEXT NOT NULL,
    app_version  TEXT,
    system       TEXT,                                -- 'windows' or 'mac', from User-Agent
    created_at   TEXT NOT NULL DEFAULT (datetime('now')),
    last_used_at TEXT                                 -- written at most hourly
);
CREATE INDEX tokens_by_account ON tokens (account_id);

CREATE TABLE invites (                                -- one-time links, spec 4.1
    code_hash  TEXT PRIMARY KEY,
    account_id TEXT NOT NULL UNIQUE REFERENCES accounts(id) ON DELETE CASCADE,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE presence (                               -- who was in use lately, spec 8.2
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    client     TEXT NOT NULL,                         -- the client's X-Client id; '' for a write without one
    active_at  TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (account_id, client)
);

CREATE TABLE notes (
    account_id TEXT    NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    uid        TEXT    NOT NULL,                      -- [a-z0-9-]{1,36}; chosen by the client
    content    TEXT    NOT NULL DEFAULT '',           -- the text, LF line endings, encrypted, base64 (8.5)
    title      TEXT    NOT NULL DEFAULT '',           -- likewise; set at each save, so the list never reads content
    chars      INTEGER NOT NULL DEFAULT 0,            -- characters in the text: SQL cannot read it
    version    INTEGER NOT NULL DEFAULT 1,            -- +1 on every change of the text
    device     TEXT,                                  -- label of who saved: 'mac', 'windows', 'web'
    color      TEXT,                                  -- NULL until one is picked
    kind       TEXT    NOT NULL DEFAULT 'note' CHECK (kind IN ('note', 'focus')),
    deleted_at TEXT,                                  -- NULL: not deleted
    size       INTEGER GENERATED ALWAYS AS (length(content)) STORED,  -- stored bytes (base64 is ASCII)
    created_at TEXT    NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT    NOT NULL DEFAULT (datetime('now')),         -- when the text was saved
    PRIMARY KEY (account_id, uid)
);

CREATE TABLE backups (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id  TEXT    NOT NULL,
    note_uid    TEXT    NOT NULL,
    content     TEXT    NOT NULL,                     -- encrypted, copied from the note
    title       TEXT    NOT NULL,                     -- likewise: the backup list shows it
    chars       INTEGER NOT NULL,
    version     INTEGER NOT NULL,                     -- the version that text had
    device      TEXT,
    size        INTEGER GENERATED ALWAYS AS (length(content)) STORED,
    saved_at    TEXT    NOT NULL,                     -- when that text was saved
    replaced_at TEXT    NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (account_id, note_uid) REFERENCES notes (account_id, uid) ON DELETE CASCADE
);
CREATE INDEX backups_by_note ON backups (account_id, note_uid, id);

CREATE TABLE settings (name TEXT PRIMARY KEY, value TEXT NOT NULL);  -- spec 10.3, and when the daily job last ran

CREATE TABLE admin_log (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    at         TEXT NOT NULL DEFAULT (datetime('now')),
    admin      TEXT NOT NULL,
    action     TEXT NOT NULL,
    account_id TEXT
);
