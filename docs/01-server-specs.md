# DeskNotes Server: Spec

**Status:** draft, nothing built · **Owner:** Tuan · **Last updated:** 2026-12-13

This is the server for **DeskNotes Community**, a free, multi-user note service run by the author on Cloudflare. It lives in two new repositories: this one for the server, private from version 1.0, and a public one for the desktop app (section 20). The author's own private setup stays as it is and is not migrated. This file is the only copy of the spec that is kept up to date.

Choices marked **(proposed)** are open to change. All limits and default numbers are proposals.

---

## 1. Overview

DeskNotes Community keeps small notes on your screen. People are invited, install the desktop app on Windows or Mac, and read and edit the same notes on a web page, on a computer or an iPhone.

| Part | What it does |
|---|---|
| Desktop app | A copy of the author's DeskNotes app, changed for this service (sections 2 and 19). Its own repository |
| Server | Accounts, each account's notes, sync, backups |
| Web pages | Sign in, the notes, the account page |
| Admin dashboard | Usage numbers and account management, for whoever runs the server |

| Topic | Choice |
|---|---|
| Users | Invited people. Each account sees only its own notes; no sharing |
| Sign-in | Invite-only: an account key for the web page, a token for each computer. The server holds no passwords and sends no email. Google sign-in is version 2.0 (section 21) |
| Connecting the app | Paste a token from the account page |
| Notes | Up to **5** per account that are not deleted (admin setting). The first non-blank line is the title |
| Kinds | `note`, or `focus` (a very short task list). Set when the note is made, never changed |
| Colour | One name per note, shared by all of the user's computers |
| Format | Plain text, any Unicode, at most **20 000** characters a note (admin setting). Never rendered as HTML or markdown |
| Concurrent edits | **Last save wins.** The text it replaces is kept as a backup |
| Sync | Clients ask at start and on a click (section 9.1), and on a timer the server sets (section 9.2). No live connection |
| Admin | Sees numbers and account details, never the text of a note |
| Cost | Free to users. The server starts on Cloudflare's free plan (section 15) |
| Who runs it | The author only. Running your own server is not offered |
| Source | Server: private. App: public, PolyForm Noncommercial 1.0.0 (section 20) |

**Not building:** passwords, email, teams or sharing, payments, markdown, real-time push, search, diffs, server-side merge, end-to-end encryption. Google sign-in and self sign-up wait for version 2.0. Dashboard charts, deactivating an account and the weekly export wait until after version 1.0 (section 18).

## 2. The app

DeskNotes Community starts as a copy of DeskNotes, the author's Tauri 2 desktop app for Windows and Mac, which is already built. This is what that app does today. It is connected by pasting a token; section 19 lists the changes for this service.

- One small window per note, optionally always on top, with a tray icon.
- The first line of a note is shown as its heading.
- A Focus window shows each line as a task card with a countdown clock. Clocks and limit settings stay on each computer.
- **All notes** lists the notes, opens and deletes them, and holds Settings (server address and token).
- The app keeps a local copy of every note, so it works offline and sends the text later.
- The token is kept in the Windows Credential Manager or the macOS Keychain. All requests are made from Rust.
- Each computer asks for the list of notes every 30 s for as long as the app runs, also with every window hidden, and when a window becomes active. It fetches only notes whose version changed; a note window that becomes active also asks for its own note. Note windows have no timer of their own.

The web page is the second client. It is how notes are read and edited on a phone, and the only place where backups are restored.

## 3. Architecture

```
Windows / Mac app ── Bearer token ──┐
                                    ├─▶ Cloudflare Worker ──── D1 (SQLite): accounts, tokens, notes, backups
iPhone / any browser ─ cookie ──────┘      │  /api/v1/…
                                           │  /notes, /account, /admin
                                           └─ daily: clean up
```

| Part | Choice |
|---|---|
| Runtime | Cloudflare Workers, TypeScript (strict) |
| Routing and HTML | Hono **(proposed)**, with its escaping HTML templates |
| Database | One D1 database for all accounts. Plain SQL, Wrangler migrations, no ORM |
| Static files | Workers static assets (free and not counted as requests) |
| Sign-in | Account key, then a session cookie, handled by the Worker |
| Rate limit | Workers rate limiting binding, keyed by account; by IP address before signing in |
| Jobs | A Cron Trigger: the daily clean-up |
| Tests | Vitest with Cloudflare's Workers test pool |

No Durable Objects, KV or queues.

## 4. Names

"Sticky" is dropped: it was a working name and collides with Microsoft Sticky Notes.

| In the copied code | New |
|---|---|
| `/api/sticky/notes`, `/api/sticky/notes/{uid}` | `/api/v1/notes`, `/api/v1/notes/{uid}` |
| `/api/sticky` (the one-note call) | Dropped. The app does not use it |
| `/sticky`, `/sticky/notes/{uid}` | `/notes`, `/notes/{uid}` |
| `/sticky/backups/{id}` | `/backups/{id}` |
| `STICKY_API_TOKEN` (one secret for the server) | A token for each computer, made on the account page |
| `sticky-list.js`, `sticky-focus.js`, `sticky-drafts.js` | `list.js`, `focus.js`, `drafts.js` |

## 5. Accounts

### 5.1 Invitation

There is no self sign-up. An admin makes each account.

1. On `/admin/accounts`, the admin enters the person's email address. The account is `invited`, and the page shows a one-time link once: `https://<domain>/invite#<code>`.
2. The admin sends the link from their own mail or chat. The server sends nothing.
3. The person opens it and presses **Accept**, which also accepts the Terms and the Privacy Policy (the time is stored). This makes the account `active`, with its `main` note.
4. The page shows their **account key** once, to save in a password manager, and signs the browser in.

- A link works once, for 7 days. Only the button uses it up, so a mail scanner that opens the link does not.
- The code is after the `#`, which browsers do not send, so it stays out of request logs. The page's script puts it in the form that **Accept** sends.
- **Lost key:** the person asks for a **New link**. Using it replaces the key and signs out every browser. Computer tokens keep working until revoked, and the account's state does not change.
- No more than `max_accounts` accounts, invited ones included.
- The first account: `npm run invite -- you@example.com` writes the invitation to the database with `wrangler` and prints the link.

The email address is for the admin to know who is who. It is stored in lowercase, one account each, and only an admin can set it.

### 5.2 Account key and tokens

| | Account key | Computer token |
|---|---|---|
| For | signing in to the web page | the app on one computer |
| Looks like | `dnk_` and 32 random bytes in base64url | `dn_` and 32 random bytes in base64url |
| Made | by accepting an invitation, or **New account key** on the account page | on the account page, with a name ("Work laptop") |
| Shown | once | once |
| Reaches | everything of the account | list, read, save, colour and delete notes |

- Only SHA-256 hashes are stored.
- The key is typed only on `/signin`. The API never accepts it as a token. The session lasts 30 days and is renewed when used, so a phone in use stays signed in.
- At most 10 tokens per account. The account page lists each token's name, app version and last use, and revokes it.
- A token cannot reach the account page, backups, export or the admin dashboard, so a lost computer is cut off by revoking its token alone.

### 5.3 States

| State | How | Tokens | Web | Data |
|---|---|---|---|---|
| `invited` | by an admin | none yet | the invite link only | kept |
| `active` | invitation accepted | work | everything | kept |
| `suspended` | by an admin | refused | only export and delete account | kept |
| `deleting` | by the user or an admin | refused | signing in offers to cancel (not after an admin's delete) | removed after **14 days** |

A refused token answers `401`, so the app stops asking and keeps any unsent text.

Cancelling a delete returns the account to what it was: one that was suspended stays suspended, and only an admin's **Reactivate** lifts that. So the suspension and who asked for the delete are stored apart from the state (section 6).

Removal takes the account's notes, backups and tokens. It leaves D1's restore history 7 days later, so **every copy is gone within 3 weeks** of the request. The privacy policy says this.

### 5.4 Limits per account

| Limit | Default | Admin setting | When reached |
|---|---|---|---|
| Notes not deleted, Focus included | **5** | `max_notes` | `409 {"error": "note limit reached"}` |
| One note | **20 000** characters | `max_note_chars` | `413 {"error": "note too long"}` |
| Backups of one note | **20** | `max_backups` | the oldest are removed (section 8.4) |
| Deleted notes | kept **7 days**, never removed early to make room | `deleted_days` | removed for good after that |
| Notes in all, deleted ones included | 3 × `max_notes` | no | `409 {"error": "too many deleted notes"}` |
| Saves, colour changes and deletes | **500** a day (UTC) | `max_writes_day` | `429 {"error": "daily limit reached"}` with `Retry-After: 3600` |
| Text of all notes, deleted ones included | 2 MB | `note_storage_mb` | `413 {"error": "account storage full"}` for a save that would grow it |
| Backups of one account | 5 MB | `backup_storage_mb` | the oldest are removed |
| Tokens | 10 | no | the account page says so |
| Requests | 120 a minute | no | `429` with `Retry-After` |

Deleted notes are not removed early because a stolen token, or a faulty client, could make and delete throwaway notes until the real ones were gone, backups included. **Delete forever**, on the web page, makes room.

The daily limit keeps one account from using up the day's database writes for everyone. It does not protect the daily request quota, as a refused request still counts (section 12).

These are the limits of the free plan, and every account has them. No paid plan is defined yet. The defaults are comfortable for notes and low on purpose: raising a limit later is easy, lowering one is not.

## 6. Data model

`migrations/0001_init.sql`:

```sql
CREATE TABLE accounts (
    id                TEXT    PRIMARY KEY,            -- random, not the email
    email             TEXT    NOT NULL UNIQUE,        -- lowercase, set by an admin
    key_hash          TEXT    UNIQUE,                 -- SHA-256 of the account key; NULL while invited
    status            TEXT    NOT NULL DEFAULT 'invited'
                      CHECK (status IN ('invited', 'active', 'suspended', 'deleting')),
    suspended_at      TEXT,                           -- kept while 'deleting', so cancelling cannot lift it
    delete_after      TEXT,                           -- set while 'deleting'
    deleted_by        TEXT    CHECK (deleted_by IN ('user', 'admin')),  -- who asked, while 'deleting'
    writes_today      INTEGER NOT NULL DEFAULT 0,     -- section 5.4
    writes_day        TEXT,                           -- the UTC day that writes_today counts
    session_version   INTEGER NOT NULL DEFAULT 1,     -- +1 signs out everywhere
    terms_accepted_at TEXT,                           -- NULL while invited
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

CREATE TABLE invites (                                -- one-time links, section 5.1
    code_hash  TEXT PRIMARY KEY,
    account_id TEXT NOT NULL UNIQUE REFERENCES accounts(id) ON DELETE CASCADE,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE presence (                               -- who was in use lately, section 9.2
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    client     TEXT NOT NULL,                         -- the client's X-Client id
    active_at  TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (account_id, client)
);

CREATE TABLE notes (
    account_id TEXT    NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    uid        TEXT    NOT NULL,                      -- [a-z0-9-]{1,36}; chosen by the client
    content    TEXT    NOT NULL DEFAULT '',           -- LF line endings
    title      TEXT    NOT NULL DEFAULT '',           -- from content at each save (7.2): the list never reads content
    version    INTEGER NOT NULL DEFAULT 1,            -- +1 on every change of the text
    device     TEXT,                                  -- label of who saved: 'mac', 'windows', 'web'
    color      TEXT,                                  -- NULL until one is picked
    kind       TEXT    NOT NULL DEFAULT 'note' CHECK (kind IN ('note', 'focus')),
    deleted_at TEXT,                                  -- NULL: not deleted
    size       INTEGER GENERATED ALWAYS AS (length(CAST(content AS BLOB))) STORED,
    created_at TEXT    NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT    NOT NULL DEFAULT (datetime('now')),         -- when the text was saved
    PRIMARY KEY (account_id, uid)
);

CREATE TABLE backups (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id  TEXT    NOT NULL,
    note_uid    TEXT    NOT NULL,
    content     TEXT    NOT NULL,
    version     INTEGER NOT NULL,                     -- the version that text had
    device      TEXT,
    size        INTEGER GENERATED ALWAYS AS (length(CAST(content AS BLOB))) STORED,
    saved_at    TEXT    NOT NULL,                     -- when that text was saved
    replaced_at TEXT    NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (account_id, note_uid) REFERENCES notes (account_id, uid) ON DELETE CASCADE
);
CREATE INDEX backups_by_note ON backups (account_id, note_uid, id);

CREATE TABLE settings (name TEXT PRIMARY KEY, value TEXT NOT NULL);  -- section 11.3, and when the daily job last ran

CREATE TABLE admin_log (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    at         TEXT NOT NULL DEFAULT (datetime('now')),
    admin      TEXT NOT NULL,
    action     TEXT NOT NULL,
    account_id TEXT
);
```

- Every accepted account has a note `main` that cannot be deleted and is always of kind `note`. The app relies on this.
- **Every query on notes and backups is scoped by `account_id`.** The data functions take it as their first argument.
- Times are UTC text, `YYYY-MM-DD HH:MM:SS`. The app reads this form.
- A backup is never changed, only removed: by its owner, by pruning, or with its note.
- Migrations are additive, so an older Worker keeps running on a newer database.
- A new state cannot be added to the check on `status` without rebuilding the table, which is risky with the cascades. A later state, such as deactivated, gets its own column, as `suspended_at` has.

## 7. API

### 7.1 Rules for every call

- Credential: `Authorization: Bearer <token>`, or the web session cookie. It decides the account; no request names one.
- Missing, wrong, revoked, or an account that is not active: `401 {"error": "unauthorized"}`. The API never redirects.
- Replies are JSON with `Cache-Control: no-store`. Errors are `{"error": "..."}`.
- `PUT` and `PATCH` need `Content-Type: application/json`, otherwise `415`. `DELETE` sends no body and needs no content type. With a session cookie, all three also need the server's own `Origin`. A body over 1 MB is `413` before parsing.
- `uid` is `[a-z0-9-]{1,36}`, lowercase only (the app uses it in file names). Anything else is `422`.
- Unknown path under `/api/`: `404 {"error": "not found"}`. Unknown method on a known path: `405`.
- Every client sends `X-Client`, a random id of 1 to 36 `[a-z0-9-]` it made once, and `X-Active: 1` as section 9.2 says. A missing or malformed one is ignored, never refused.
- The list and single-note reads answer with `X-Poll-Seconds`, on `200` and `304` alike.

### 7.2 Calls

| Call | Send | Success |
|---|---|---|
| `GET /api/v1/notes` | optional `If-None-Match` | `200 {account, client, notes: [{uid, title, version, updated_at, device, color, kind}]}` with `ETag`, or `304` |
| `GET /api/v1/notes/{uid}` | optional `If-None-Match: "<version>"` | `200 {content, version, updated_at, device, kind}` with `ETag: "<version>"`, or `304` |
| `PUT /api/v1/notes/{uid}` | `{content, base_version, device, kind?}` | `200 {version, updated_at, conflict, backup_id}` |
| `PATCH /api/v1/notes/{uid}` | `{color}` | `200 {color}` |
| `DELETE /api/v1/notes/{uid}` | nothing | `200 {"deleted": true}` |

**The list** holds the notes that are not deleted, newest change first.

| Field | Meaning |
|---|---|
| `account` | The account's id. The app uses it to notice that a token belongs to another account |
| `client` | Settings for the app (section 9.3) |
| `title` | First non-blank line, whitespace collapsed, cut to 60 characters (`…` as the last), or `""`. Worked out when the text is saved |
| `color`, `kind` | On every entry; `color` is a string or `null` |

The `ETag` is a hash of the whole reply. Clients treat it as an opaque string. Accept a weak `W/"…"` form and a comma-separated list in `If-None-Match`.

The app sends `User-Agent: DeskNotesCommunity/<version> (<system>)`; the server notes the version and system on the token.

### 7.3 Reading

| Case | Answer |
|---|---|
| Deleted note | `410 {"error": "note deleted"}`, also when `If-None-Match` names its version |
| No such uid in this account | `404 {"error": "no such note"}` |

The exact words `no such note` matter: the app treats that `404` as "gone" and any other `404` as "try again later".

### 7.4 Saving (`PUT`)

| Field | Rule |
|---|---|
| `content` | String. `\r\n` and `\r` become `\n`. Over `max_note_chars` is `413`, unless the text is no longer than what is stored; a lone surrogate is `422` |
| `base_version` | Integer: the version the text was based on, `0` if never synced. Otherwise `422` |
| `device` | Optional. Reduced to letters, digits, space, dot, dash and underscore, at most 32 |
| `kind` | Optional `note` or `focus`; anything else is `422`. Counts only when this save creates the note; ignored for `main` |

| Case | Answer |
|---|---|
| Same text as stored | No change, no backup: `200` with the current version, `conflict: false` |
| Creates a note | `200 {"version": 1, …, "conflict": false, "backup_id": null}` |
| Blank text, unknown uid, `base_version` 0 | `200` with `"version": 0, "updated_at": null`; nothing stored |
| Blank text, unknown uid, `base_version` above 0 | `404 {"error": "no such note"}` |
| Would be one note over `max_notes` | `409 {"error": "note limit reached"}` |
| Would be one note over 3 × `max_notes`, deleted ones included | `409 {"error": "too many deleted notes"}` |
| Over `max_writes_day`, also for a colour change or delete | `429 {"error": "daily limit reached"}`, `Retry-After: 3600` |
| Would grow the account past 2 MB | `413 {"error": "account storage full"}`. The app keeps the text |
| Changed text to a deleted note | Brings it back, even above `max_notes` |
| Stale `base_version` and a backup was made | `conflict: true`, `backup_id: N` |
| Anything else | `conflict: false`, `backup_id: null` |

A save never fails because of another device.

### 7.5 Colour (`PATCH`) and delete

`color` is 1 to 20 lowercase letters `a-z`; anything else, `null` included, is `422`. The server keeps no palette. A colour change is **not an edit**: `version`, `updated_at`, `device`, list order and backups stay. Deleted note: `410`. Unknown uid: `404`, and nothing is created.

Delete is a soft delete. Repeating it, or naming an unknown uid, also answers `200`, so a lost reply can be retried. `main`: `403`. **Delete forever** exists on the web page only.

## 8. Saving rules

### 8.1 When the replaced text is kept

Blank text is never kept. A save that only adds text, with an up-to-date base, keeps nothing. Otherwise the replaced text becomes a backup when **any** of these is true:

| Rule | Condition | Catches |
|---|---|---|
| Clash | `base_version` is stale (the only case reporting `conflict`) | two devices saving over each other |
| Big removal | at least 100 characters removed, or at least half of the note | wipes, deleted blocks, paste-overs |
| No recent copy | something was removed or changed, and the note has no backup or the newest is over 60 minutes old | the first change after a break |
| Shrinking | the new text is shorter, and the replaced text is at least 100 characters longer than the newest backup | many small deletions that add up |

"Removed" is the stretch of the old text between the start and the end it shares with the new text.

**Count characters by code point**, not by JavaScript's `length`, for every character limit and rule. Storage limits count bytes.

### 8.2 Two saves at the same moment

Several Workers can run at once and D1 has no interactive transactions, so the server does not lock. It writes only if the note is still at the version it read:

```
save(account, uid, content, base_version, device, kind), at most 3 tries:
    max_writes_day writes already made today: 429
    cur = SELECT … FROM notes WHERE account_id = ? AND uid = ?
    check the storage limit if the text grows
    if no row:
        blank text: 404 if base_version > 0, else {version: 0}
        DB.batch([
            INSERT INTO notes (…) SELECT … WHERE (SELECT COUNT(*) FROM notes
                   WHERE account_id = ? AND deleted_at IS NULL) < max_notes
                   AND (SELECT COUNT(*) FROM notes WHERE account_id = ?) < 3 * max_notes
                   ON CONFLICT (account_id, uid) DO NOTHING,
            count the write on the account
        ])
        stored: done.  At either count: 409.  Otherwise another request made it: try again
    else:
        same text: return the current version
        keep = worth_keeping(cur, content, base_version != cur.version)
        DB.batch([                                  -- one transaction
            if keep: INSERT INTO backups (…) SELECT … FROM notes
                     WHERE account_id = ? AND uid = ? AND version = ?,
            UPDATE notes SET content = ?, title = ?, version = version + 1, device = ?,
                   updated_at = datetime('now'), deleted_at = NULL
                   WHERE account_id = ? AND uid = ? AND version = ?,
            if keep: the pruning of section 8.4,
            count the write on the account
        ])
        the UPDATE changed a row: done.  Otherwise try again
3 tries used: 503
```

Restoring a deleted note uses one conditional `UPDATE` with the same count.

### 8.3 Server errors

A database error, including a used-up daily quota, must answer `5xx`, never `4xx`. The app keeps the text and retries on `5xx`, but stops retrying that text on most `4xx`.

### 8.4 Pruning backups

Without pruning, one account could fill the database that everyone shares.

| Rule | Value |
|---|---|
| Count | at most `max_backups` (**20**) backups a note |
| Size | at most **5 MB** of backups an account |
| Age | older than **90 days** is removed, but the newest 3 of each note stay |

**What survives a flood.** A bug or a stolen token could save over and over and push every good backup out. So for each note, **the first backup of each of the last 7 days** is protected: it holds the text as it was before that day's first replacement.

- To meet the count or size rule, remove the oldest unprotected backups first, then the oldest protected ones.
- A note's newest backup is never removed.
- Count and size are applied in the batch that adds a backup; age by the daily job.

The web page says that old backups are removed automatically.

## 9. What clients rely on

The desktop app does this already; the web page must too.

| Event | Action |
|---|---|
| Every keystroke | Write the text to a local draft. No network |
| 1 s pause, or 10 s of continuous typing | Save |
| Window loses focus, hides or closes | Save at once |
| The app starts, a window becomes active, or time passes | Ask with `If-None-Match` (sections 9.1 and 9.2) |

- One save in flight at a time; nothing is sent when the text is unchanged.
- Text arriving from the server never replaces unsent typing. Line endings are compared as LF.
- The cursor stays in place when a newer text is shown.
- A late reply from the server never puts older text back on screen.
- A change made on another device is not skipped when local typing is undone.
- Network error or `5xx`: keep the draft, retry after 5, 10, 30, then every 60 s.
- `401`: stop and ask the user to sign in or check the token. `429`: wait `Retry-After`. For `daily limit reached` only saving waits: reading goes on.
- A note missing from the list is closed only after asking for it (`410`, or `404 no such note`) and only with nothing unsent.
- **Local copies and drafts belong to one account.** Nothing typed under one account is ever sent with another's credential.

### 9.1 When the app fetches

| When | What is asked for |
|---|---|
| The app starts | The list of notes, and each open note |
| A note window becomes active (a click, Alt+Tab) | That note, and the list |
| **All notes** becomes active | The list, then every open note that changed |
| A closed note is opened | That note |
| The network comes back | Each open note |
| The timer, below | The list, then every open note that changed |

- The list carries every note's title and time, not its text. The text of a closed note is fetched when it is opened.
- Only what changed is downloaded: otherwise the server answers "not changed".
- A list asked for less than 5 seconds ago is not asked for again.
- A note with unsent typing sends it first, and nothing that arrives replaces it. The text it replaces on the server is kept as a backup.
- The timer runs while the app runs, with every window hidden too.
- Nothing is asked while the app is quit, the computer sleeps, no connection is set up, the token is rejected, or a lockout is running.

The web page asks when it is shown or given the focus, then on the same timer; hidden, it asks nothing.

### 9.2 How often the timer runs

A change can only come from another device, and only while someone is using it. So the server, not the app, decides the interval, and says it in `X-Poll-Seconds`:

| Another device was in use in the last 10 minutes | The timer runs |
|---|---|
| yes | every **30 seconds** |
| no | every **5 minutes** |

**In use** means that a window has just become active, or a note was saved. A computer that only runs, or sits locked with a window in front, does not count.

- The app sends `X-Client`, a random id it made once, and `X-Active: 1` with the first request after one of its windows becomes active. A save, colour change or delete counts by itself.
- "Another device" is any other `X-Client`: a second computer, or the web page on a phone.
- `X-Active: 1` is sent until a request carrying it has been answered with something other than `401`, `429` or `5xx`, so a failed request does not lose it. A refused write does not count as use.
- A reply with a shorter `X-Poll-Seconds` than the wait already running starts the wait again.
- The web list page, reloading itself because another device changed something, does not send `X-Active`.
- One computer used alone therefore asks every 5 minutes, and at once on a start or a click.
- The first change from a device that was quiet can take up to 5 minutes to show on another, unless you click a window there.
- The app holds any value between 15 and 3600 seconds, and uses **30** when the header is missing or wrong, so a server without this feature behaves as before.

On this server:

- The two values are `poll_busy_seconds` (30) and `poll_quiet_seconds` (300), set on `/admin/settings`.
- "Another device" means another `X-Client` of the same account. Two computers that share a token still count as two.
- The server notes who is in use in `presence`, writing only if the stored time is over 2 minutes old.
- An account has at most 20 `presence` rows. A new id beyond that takes the oldest row if that row is over 10 minutes old, and is not stored otherwise, so made-up ids cannot use up the database writes.
- A request without `X-Client` is answered `30`. A write without one counts as another device.

### 9.3 Settings the server sends

An admin changes these on `/admin/settings`. They travel in the list reply, under `client`, so no extra request is made; a change reaches each app the next time it reads the list.

| Field | Default | The app |
|---|---|---|
| `max_notes` | 5 | stops offering **+** at this many |
| `max_note_chars` | 20 000 | says "Too long to save" over this; it never cuts text |
| `latest_app` | none | offers the update, with a link to the app's own releases page |
| `min_app` | none | says that an update is needed; it keeps working |
| `notice` | empty | shows it as plain text (at most 200 characters) in **All notes** |

A server that sends no limits gets the app's own, 20 notes and 100 000 characters. The server sends no addresses, markup or code.

## 10. Web pages

Server-rendered pages with a little script, usable at 320 px wide and on a desktop. Own stylesheet, no CDN. Light and dark follow the system.

### 10.1 Public

| Page | Shows |
|---|---|
| `/` | The homepage (below). Signed in: redirects to `/notes` |
| `/download` | Windows and Mac installers (latest release of the app's repository), what the unsigned-app warnings look like and how to get past them |
| `/guide` | How to start, using notes, using the phone, questions and fixes |
| `/privacy`, `/terms` | Plain-language pages |
| `/invite` | Accept an invitation (section 5.1) |
| `/signin`, `POST /logout` | Paste the account key; sign out |

**Homepage**, from the top:

1. One sentence on what it is, a screenshot, **Sign in** and **Download**. It says that accounts are by invitation, with the contact address.
2. Three steps: download the app, make a token on the account page, paste it into the app.
3. What it does: notes that stay on top, the same on every computer and the phone, lists and checkboxes, Focus, replaced text kept.
4. What it is not: not end-to-end encrypted; free and best effort.
5. Links: guide, the app's source code and problem reports on GitHub, privacy, terms.

**Guide** topics: connect a computer with a token; a lost account key; add the web page to an iPhone home screen; lists and checkboxes; Focus; get back replaced text; "my note did not update" and "token refused"; download or delete your data.

### 10.2 Signed in

After the first sign-in, `/notes` shows a **Get started** panel with the three steps until the first computer has connected.

| Page or action | Shows / does |
|---|---|
| `GET /notes` | Notes, newest change first: title, time, device, **Focus** label. **+ New** (hidden at the note limit), **Show deleted** |
| `GET /notes/new` | Redirects to a new uid. Nothing is stored until something is typed |
| `GET /notes/{uid}` | Editor, status line, **Delete** (not on `main`), backups |
| `POST /notes/{uid}/delete`, `/restore`, `/purge` | Delete, restore (refused at the note limit), delete forever (deleted notes only) |
| `POST /notes/{uid}/backups/delete-all` | Delete that note's backups |
| `GET /backups/{id}`, `POST /backups/{id}/restore`, `/delete` | Read one backup; make it the note's text; delete it. Another account's id is `404` |
| `GET /account` | computers with **Revoke**, **Make a token**, **New account key**, storage used, **Download my data**, **Sign out everywhere**, **Delete account** |
| `GET /account/export` | What there is to download: the account and every note, deleted ones too, without text |
| `GET /account/export/notes/{uid}` | One note with its text |
| `GET /account/export/notes/{uid}/backups?after=<id>` | That note's backups, 5 at a time |

**Download my data** is put together in the browser from the three export calls, to stay within the CPU limit, and saved as one JSON file. It waits when told `429`. The calls take the session cookie only, never a token, and work for a suspended account, which the API refuses.

Actions that destroy something ask for confirmation. Deleting the account asks the user to type the word "delete".

**Note page**

- While visible it follows sections 9.1 and 9.2.
- One large textarea. It says "Too long to save" over `max_note_chars` and never cuts text. Status: "Saved · just now", "Unsaved changes", "Not saved, retrying…", "Signed out".
- Drafts in `localStorage` under `{account}:{uid}`, pushed when the page returns, when it goes online, and by the list page (which marks them **Unsaved**). A draft is removed once saved; signing out sends and then removes them.
- On `pagehide` or a hidden tab, one `fetch(…, {keepalive: true})` (only for bodies under 60 KB).
- A conflict shows a notice with a link to the backup.
- A deleted note is read-only, with **Restore** and **Delete forever**. **Delete** sends unsent text first.
- **Backups (N)**: time, device, character count and first line. Select a short `substr` and `length`, never whole notes.

**Typing helpers** (the same files the app uses)

- Lists continue on Enter (`-`, `*`, `•`, `1.`, `1)`, `[ ]`); Enter on an empty item ends the list; Tab and Shift+Tab indent list lines. Vietnamese Telex and other IME input are left alone while composing.
- A tap or click on `[ ]` ticks it without opening the phone keyboard.
- A Focus stops typing and pasting at 3 tasks of 30 characters. The server never cuts or refuses text for these limits.

**On an iPhone:** a web app manifest and `apple-touch-icon` for **Add to Home Screen**. The page does not open without a signal (no service worker in version 1).

Times are shown in the viewer's own time zone. Not on the web page in version 1: making a Focus, clocks, colours.

## 11. Admin pages

Under `/admin`, for signed-in accounts whose email is in `ADMIN_EMAILS`. Everyone else gets `404`. **No admin page shows the text or title of a note.**

| Page | For |
|---|---|
| `/admin` | Dashboard: is the service healthy, and is it growing |
| `/admin/accounts`, `/admin/accounts/{id}` | Find and manage accounts |
| `/admin/settings` | What can be changed without a release |
| `/admin/log` | What admins did, and when |

### 11.1 Dashboard

**Health**, first on the page. Each line is fine, **warning** or **problem**, with what to do:

| Line | Warning when | Suggested action |
|---|---|---|
| Database size (of 500 MB; D1 reports it with every query) | over 350 MB | lower the storage limits, or move to Workers Paid |
| Accounts (of `max_accounts`) | over 90% | raise the cap if the lines above allow it |
| Last daily job | older than 2 days | check the Cron Trigger |

**Numbers:** accounts (all, and by state), new in 7 and 30 days, active in 1, 7 and 30 days, computers connected (Windows and Mac), notes, Focus notes, storage used.

**Lists:** app versions in use; the 10 accounts using the most storage.

Requests, errors and CPU time are not shown here in version 1.0: the page links to Cloudflare's dashboard, which has them. Look there weekly at first.

### 11.2 Accounts

- **Invite:** an email address gives a one-time link (section 5.1), shown once, to copy.
- **List:** email, created, last seen, state, notes, storage, computers. Search by email, filter by state, sort by last seen or storage.
- **One account:** the same, plus its computers (name, system, app version, last use). Actions: **New link**, **Suspend**, **Reactivate**, **Revoke all tokens**, **Delete**. Each asks for confirmation and is logged.

### 11.3 Settings

Each shows its value, default and allowed range.

| Group | Setting | Default |
|---|---|---|
| Accounts | `max_accounts` | 50 |
| Sync (section 9.2) | `poll_busy_seconds` (15 to 300) | 30 |
| | `poll_quiet_seconds` (30 to 3600) | 300 |
| App (section 9.3) | `latest_app`, `min_app` | none |
| | `notice` | empty |
| Website | Banner text on every page | empty |
| | Contact address for problems and data requests | empty |
| Free plan limits (section 5.4) | `max_notes` (1 to 20) | 5 |
| | `max_note_chars` (1 000 to 100 000) | 20 000 |
| | `max_backups` (5 to 50) | 20 |
| | `deleted_days` (1 to 30) | 7 |
| | `note_storage_mb` (1 to 20): text of all notes, per account | 2 MB |
| | `backup_storage_mb` (1 to 50): backups, per account | 5 MB |
| | `max_writes_day` (100 to 20 000): saves, colour changes and deletes, per account | 500 |

Under these the page estimates requests a day for the computers now connected, so the effect of a change is seen before saving it.

The free plan limits can be changed here at any time and apply to every account. There is no paid plan yet, so there are no limits per account or per plan.

Lowering a limit never cuts a note's text or deletes a note that is not deleted: a long note can be shortened but not grown, and no note can be added over the count. Fewer backups or days take effect at the next save or daily job, and remove old copies for good.

**Not settings:** the session secret and `ADMIN_EMAILS` are set with `wrangler`, never on a page. Tokens per account and requests a minute are fixed.

## 12. Security and privacy

| Concern | Measure |
|---|---|
| Account isolation | Account id comes only from the credential. Every query is scoped by it. Tested with two accounts on every route |
| App tokens and account keys | 256 random bits, stored hashed, replaceable. Guessing is hopeless, so there is no lockout |
| Invitations | A link works once, for 7 days. Whoever opens it first gets the account, so send it only to that person. `/invite` and `/signin` are rate limited by IP address, which is not stored |
| Web session | Signed cookie (`SESSION_SECRET`) with account id and `session_version`; `HttpOnly`, `Secure`, `SameSite=Lax`; 30 days, renewed when used. The account's state is checked on every request |
| Forged requests | State-changing requests with a cookie, and the forms on `/signin` and `/invite`, must carry the server's own `Origin` |
| Abuse | Only invited people have accounts. Per-account rate, daily write and storage limits, account cap, suspend |
| Headers | `Content-Security-Policy: default-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'`, `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: same-origin`. Not `no-referrer`: under it a browser sends `Origin: null` with a form post, which the check above refuses |
| Output | Text only goes into a `<textarea>` or through escaping. No inline scripts |
| Logs | Never a token, account key, invite code, cookie or note text |
| Secrets | `wrangler secret put`; locally in `.dev.vars` (ignored by git). None in the repository |
| Stored personal data | Email address only. No name, no photo, no IP address |

**Not protected**, and said plainly on the privacy page:

- Notes are not end-to-end encrypted. Whoever runs the server, and Cloudflare, can read them. Do not keep passwords in notes.
- The address is public. Anyone, including an account with a faulty client or a stolen token, can use up the free daily request quota, which stops the server until 00:00 UTC. A refused request still counts, so nothing in the Worker prevents this. A Cloudflare rate limiting rule on the domain may stop a flood before it reaches the Worker (to check in step S0); it would not stop a slow, steady client.

## 13. Backups and recovery

| Layer | Covers | Kept |
|---|---|---|
| `backups` table | One user's overwritten or wiped text; restored by the user | Section 8.4 |
| D1 Time Travel (built in) | The whole database | 7 days on the free plan |

Version 1.0 keeps no other copy. If the database is deleted, or damage goes unnoticed for more than 7 days, the only other copies are what people saved with **Download my data**. The terms say so.

Time Travel rewinds **every account** to the same minute, so use it only for damage to everyone's data.

**Daily job** (SQL only): note the time it ran; remove accounts past `delete_after`; notes deleted over `deleted_days` ago; backups past the age rule; accounts with no note text that have not been seen for 90 days; `presence` rows older than a day; expired invitations.

**Restore:** `wrangler d1 time-travel restore`, written into the README and tried once on a test database before release.

## 14. Deployment on Cloudflare

Needs a Cloudflare account, Node, and a domain (section 16).

**Cloudflare**

```bash
npm install
npx wrangler login
npx wrangler d1 create desknotes                 # put the database_id in wrangler.jsonc
npx wrangler d1 migrations apply desknotes --remote
npx wrangler secret put SESSION_SECRET           # python -c "import secrets; print(secrets.token_urlsafe(32))"
npx wrangler secret put ADMIN_EMAILS
npx wrangler deploy
npm run invite -- you@example.com                # your own account (5.1)
```

```jsonc
{
  "name": "desknotes",
  "main": "src/index.ts",
  "compatibility_date": "2026-12-01",
  "routes": [{ "pattern": "<domain>", "custom_domain": true }],
  "assets": { "directory": "./public" },
  "d1_databases": [{ "binding": "DB", "database_name": "desknotes", "database_id": "<yours>" }],
  "ratelimits": [{ "name": "LIMIT", "namespace_id": "1001", "simple": { "limit": 120, "period": 60 } }],
  "triggers": { "crons": ["0 3 * * *"] }
}
```

- Keep bot protection off for `/api/`: the app is not a browser.
- **Updating:** `git pull`, apply migrations, `wrangler deploy`. Going back: `wrangler rollback`.
- **Local development:** `npx wrangler dev --port 8099`, secrets in `.dev.vars`, `npm run invite -- --local you@example.com` for an account. The app accepts `http://127.0.0.1:8099`.
- **CI:** GitHub Actions runs the type check and tests on each push. Deploying stays a manual command.

## 15. Free plan budget

On its timer a quiet computer asks 12 times an hour and a busy one 120 (section 9.2). A sleeping computer does not ask.

| 30 users | Requests a day (limit 100 000) |
|---|---|
| 1 computer each, never asleep | about 29 000 |
| 2 computers each, awake 8 hours | about 26 000 |
| 2 computers each, never asleep | about 37 000 |
| For comparison: 2 computers each, never asleep, always every 30 s | about 186 000 |

Assumed for each user: another device in use for 2 hours a day, during which a computer asks every 30 s, and about 450 requests for saves, reading changed notes, starts, clicks and the web page. These are estimates, not measurements. By the same sums the free plan has room for **about 80 to 115 users**.

If a day passes 70 000 requests, raise `poll_busy_seconds` to 60.

Limits as read from Cloudflare's pages on 2026-12-12; check them again before release.

| Limit | Free plan | Expected at 30 users |
|---|---|---|
| Worker requests | 100 000 a day | the table above |
| CPU per request | 10 ms | **not measured** (step S0) |
| D1 rows written | 100 000 a day | under 40 000 |
| D1 rows read | 5 million a day | under 2 million |
| D1 size | 500 MB a database | well under, at a few hundred KB a user |
| Cron Triggers | 5 an account | 1 |

- **At the limit**, requests fail until 00:00 UTC. Computers keep their text and send it later.
- **Levers without a new app release:** raise `poll_busy_seconds`, then `poll_quiet_seconds`; lower `max_accounts`.
- Watch the daily requests on Cloudflare's dashboard; the admin page does not show them in version 1.0.
- **Move to Workers Paid** ($5 a month; 10 million requests a month, 10 GB database) when requests stay near the limit after those, CPU errors appear, or the database passes 350 MB.
- The storage limits of 5.4 are upper bounds. If every account filled them, about 70 accounts would fill 500 MB; watch the size on the dashboard.

## 16. Running it alone, with little money

| Practice | Why |
|---|---|
| Own a domain from the first day (about $10 a year) | The app stores the server address. Moving from a free `workers.dev` address later would break every user's setup. Google sign-in (section 21) also needs one to show the app's name |
| No passwords, email or payments | Nothing to reset, bounce or refund |
| Invite people yourself | No mail service and no sign-up abuse. A lost key is the one thing that needs you |
| Everything self-service: tokens, restore, export, delete | No support requests for routine things |
| Settings the server sends, account cap, banner | Handle load and news without releasing the app |
| App offers the new version (`latest_app`) | Otherwise old versions have to be supported for ever |
| Support through Issues and Discussions on the app's repository | Free, public, and users answer each other |
| GitHub Actions and Releases for builds and downloads | Free for the public app repository. The private server repository has GitHub's free monthly minutes, enough for its tests |
| Leave Windows installers unsigned for now | Free signing by [SignPath Foundation](https://signpath.org/terms) needs an OSI-approved licence, which PolyForm Noncommercial is not. Mac signing has no free route (Apple charges yearly) |
| A free uptime checker on a health address (`/health`) | You hear about an outage before users tell you |
| Say what the service is: free, best effort | Put it in the terms, with how to export everything |

**Email later, if ever.** It would be needed to send invitations, warn people before removing an unused account, or announce something. Candidates: [Resend](https://resend.com/pricing) (free for 3 000 a month, 100 a day, needs your own domain) or Cloudflare Email Sending (needs Workers Paid). Keep it behind one `send_email` function.

## 17. Tests

| Area | Cases |
|---|---|
| Isolation | two accounts: same uid, other account's backup id, export, tokens; nothing crosses |
| Accounts | invite and accept; a used, expired or replaced link; opening a link without **Accept**; the account cap; each state and its effect on tokens and pages; delete, cancel, removal; a suspended account that deletes and cancels stays suspended; an admin's delete cannot be cancelled; sign out everywhere |
| Sign-in | wrong key; a key used as a token, and a token used as a key; a new key signs out other browsers; rate limit |
| Save | create and repeated create; `ETag`/`304`; stale base makes one backup; identical text does nothing; blank unknown uid; the note and length limits, lowered limits, and revival; the title follows the text; `404` and `410`; line endings; 413, 415, 422 |
| Limits | making and deleting notes over and over never removes a deleted note early and stops at 3 × `max_notes`; **Delete forever** makes room; the daily write limit and its reset at 00:00 UTC |
| History and pruning | every rule of 8.1 and its opposite; count, size and age; a flood of saves keeps each day's protected backup; newest never removed |
| Concurrency | parallel saves to one note keep every replaced text; parallel creates never exceed either note count |
| Security | every route without a credential; no token or key shown a second time; `Origin` check; a `DELETE` with a token and no content type works; hostile text is escaped; admin routes for a non-admin |
| Export | every note, deleted ones and backups included; works when suspended; refuses a token |
| Polling | alone: 300; another client active: 30; its own activity never makes it busy; 10 minutes later: 300 again; header on `304`; no `X-Client`: 30; many made-up client ids stay within 20 rows |
| Settings | bounds on the server; a change alters the list `ETag` |
| Jobs | clean-up removes only what is due |
| The app's contract | a script makes the desktop app's calls (paths, headers, `ETag` strings, `DELETE` with no body, the `409`, `413` and `429` replies) against a local server |
| Scripts | list and Focus rules under Vitest |
| By hand | every form in a real browser; offline then reconnect on the web page; iPhone Safari with Telex; ticking by tap; accepting an invitation on an iPhone |

## 18. Build plan

Version 1.0 is the server and its web pages. The app's repository is started after it.

| Step | Content | Done when |
|---|---|---|
| S0 | Spike on a free Worker: a 100 000-character save and read; the app's `ETag` round trip; the reply when a limit is hit; the rate limit binding; a form post under the headers of section 12; whether a rate limiting rule on the domain stops requests before the Worker | CPU stays within 10 ms or the design is changed; nothing surprises the app's status handling (it reads `429` as a wait) |
| S1 | Schema, notes API, saving rules, limits, pruning, with test accounts | Save, limit, history, concurrency and isolation tests pass |
| S2 | Invitations, account key, sessions, account page, tokens, export, delete; the contract script | Account, security and export tests pass, and the contract script |
| S3 | Homepage, download, guide, note pages and scripts | Checked by hand on a desktop browser and an iPhone |
| S4 | Admin pages | An admin can suspend an account, and a changed interval is in the next reply's `X-Poll-Seconds` |
| S5 | Daily job, restore | A test database is restored with Time Travel |
| S6 | Version 1.0: domain, privacy and terms | The server checklist of section 20.4; the repository is made private |

**After 1.0: the app.** Its repository is made as in section 20.3, with the changes of section 19, and then the first few users are invited. Until it has run against the server, the contract script is the only proof that the two fit, so expect small server fixes then.

**Left for after 1.0**

| Feature | What it needs |
|---|---|
| Dashboard charts, with requests, errors and CPU time | A `daily_stats` table written by the daily job; Cloudflare's [GraphQL Analytics API](https://developers.cloudflare.com/analytics/graphql-api/tutorials/querying-workers-metrics/) with a read-only token |
| Deactivate account (the user switches it off, and signing in turns it back on) | A `deactivated_at` column, a button on the account page |
| Weekly export of the database to R2, kept 4 weeks | A Workflow that calls D1's export API ([example](https://developers.cloudflare.com/workflows/examples/backup-d1/)), a private bucket, a token. D1 answers no queries during an export, so run it at a quiet hour. Removed data then lasts up to 6 weeks, and the privacy policy changes |

## 19. Changes to the desktop app

These are made in the app's new repository, after server 1.0.

### 19.1 Its own identity

A person may have both apps installed, the author among them. With the same identity, installing one could replace the other, and they would share local notes and the saved token.

| | Private app | DeskNotes Community |
|---|---|---|
| Product name (installer, tray, window titles) | DeskNotes | DeskNotes Community |
| Identifier, which also names the data folder | `com.andy.desknotes` | `com.tuangatech.desknotes-community` **(proposed)** |
| Keychain service and user | `desk-notes`, `andy` | `desk-notes-community`, `connection` **(proposed)** |

### 19.2 Changes

| File | Change |
|---|---|
| `tauri.conf.json`, `secrets.rs` | The identity above |
| `src-tauri/src/api.rs` | `/api/sticky/notes` becomes `/api/v1/notes`; send `User-Agent`, `X-Client` (an id made once) and `X-Active` (until answered, section 9.2); read `account`, `client` and `X-Poll-Seconds` |
| `src-tauri/src/notes_list.rs` | Wait `X-Poll-Seconds`, within the bounds of section 9.2, instead of a fixed 30 s; a shorter value cuts the running wait |
| `api.rs`, `notes_list.rs`, `windows.rs` | Switching accounts (19.3) |
| `src/sync.ts`, and wherever 20 notes or 100 000 characters is written | Take `max_notes` and `max_note_chars` from the server; treat `note limit reached` like `20 notes already` |
| `src/sync.ts` | Say **Account storage full**, **Too many deleted notes** (delete some forever on the web page) and **Daily limit reached** for those replies; today they would read as an app problem or a lockout. After **Daily limit reached**, stop saving only and keep reading: today any `429` stops every request |
| `src-tauri/src/web.rs` | `/sticky` becomes `/notes`; `/sticky/backups/{id}` becomes `/backups/{id}`; the releases link points to the new repository; a **Get a token** link to `/account` |
| `src/notes.ts`, `notes.html` | The service's address as the default (the field stays, for a local server); replace "Andy" in the wording; show the notice and the update offer |
| Tests and docs | Point the stand-in and contract tests at the new paths |

### 19.3 Switching accounts

Today, a new token for the same server address keeps the local copies: only a new address sets them aside (`connection_changed`). On a multi-user server that would mix two people's notes. The fix:

1. Keep the `account` id with the address and token, **and in every local note file**, as the address is today. A switch that stops halfway is then caught when a copy is next loaded.
2. When connecting, compare it with the new token's reply. The same account: carry on.
3. Another account or address: first send what is unsent **with the old token**, set aside the local copies, the cached list, the clocks and the settings of each note, and only then start using the new one.
4. If the old token is refused, send nothing: set the copies aside and say how many had unsent text. It is never sent with the new token.

The order matters: today the new connection is put in use before the windows are asked to send what they have. This was found by reading the code, not by running it.

Unchanged: saving, offline copy, how the keychain is used, and window behaviour.

## 20. Repositories, licence and release

### 20.1 Two repositories

| | Server | App |
|---|---|---|
| Repository | [tuangatech/desknotes-server](https://github.com/tuangatech/desknotes-server) | a new one, to be named |
| Visibility | public until 1.0, then private | public |
| Licence | none: all rights reserved | PolyForm Noncommercial 1.0.0 |
| Holds | the Worker, web pages, tests, this spec | the Windows and Mac app, installers, the public issue tracker |

```
desknotes-server/
├── wrangler.jsonc · package.json · migrations/
├── src/          index.ts, auth/, api/, web/, admin/, jobs/,
│                 notes/ (saving and pruning rules, no Cloudflare imports)
├── public/       styles, page scripts (list.js, focus.js), icons, manifest
├── tests/
└── docs/
```

- **`list.js` and `focus.js`** belong to the server repository. The app holds unchanged copies, as it does with Andy's today: fix a rule in the server, then copy.
- **The API contract** (sections 7, 9 and 19) is copied into the app repository's docs, as the server's is private. A change to the API is made here first.

### 20.2 The server repository

- Until it is private, treat every push as published: no secrets, private server addresses, account ids or database ids. Making it private later does not take back copies already made.
- This spec was first committed in the public `desk-notes` repository, as `docs/10-server-specs.md`. That copy is no longer updated, and stays readable there and in its history.

### 20.3 The app repository

**Licence:** [PolyForm Noncommercial 1.0.0](https://spdx.org/licenses/PolyForm-Noncommercial-1.0.0.html), written for software that may be used for non-commercial purposes only. Personal use, study, charities, schools and government bodies are covered.

- It is **source available**, not "open source": the Open Source Initiative does not approve licences that forbid commercial use. The homepage and README say "source available".
- People using the hosted service may use the app for anything, at work too. The terms of the service say so **(proposed)**; the licence alone would not allow it.
- Libraries and Tabler Icons keep their own licences.
- Have a lawyer check the choice before money is involved.

**No contributed code for now.** The README says that bug reports and ideas are welcome and pull requests are not merged. Taking code later needs contributor terms first: without them, [GitHub's terms](https://docs.github.com/en/site-policy/github-terms/github-terms-of-service) (D.6) put a contribution under the repository's non-commercial licence, and the author could not sell what contains it.

### 20.4 Checklists

Server 1.0:

- [ ] Privacy policy and terms published; a contact address for problems, abuse and data requests.
- [ ] README: self-contained set-up and deploy, restore, security limits.
- [ ] The repository is private.

App, before its first release:

- [ ] The `LICENSE` file, and the credit for Tabler Icons.
- [ ] No private server address, account id or database id; no docs about the private app or server, and no `temp/`. A fresh git history.
- [ ] README: what it is, screenshots, install, the installers' warnings (not signed), and that the Mac build is as tested as it really is.
- [ ] Private vulnerability reporting turned on in the repository's settings.

## 21. Version 2.0: Google sign-in

Not built in version 1. It is for when there are many more users and inviting by hand is too much work. It adds self sign-up and a button that connects the app without copying a token.

### 21.1 Signing in with Google

- Server-side authorization code flow with `state`, `nonce` and PKCE. Scopes: `openid email` only.
- The ID token comes straight from Google's token endpoint over HTTPS; check `iss`, `aud`, `exp`, `nonce` and `email_verified`.
- An account is identified by Google's `sub`, not by the email address, which can change.
- With self sign-up, a first sign-in creates the account if registration is open and there are fewer than `max_accounts`.

### 21.2 Accounts made before

The user signs in with Google, then pastes their account key once; the two are linked. Any Google account works, whatever address was invited, so version 1 asks for no Gmail address. Do not link by matching email addresses: for addresses outside Gmail and Google Workspace, [Google does not vouch for who holds them now](https://developers.google.com/identity/gsi/web/guides/verify-google-id-token). Account keys keep working.

### 21.3 Signing in from the app

The user clicks **Sign in with browser**, signs in with Google and presses **Allow**. Nothing is copied or typed. This is the usual way for a desktop app to sign in: a redirect to the computer itself, protected with PKCE ([RFC 8252](https://www.rfc-editor.org/rfc/rfc8252)).

1. The app asks `GET /api/v1/server`. A server that answers `{"browser_sign_in": true}` gets the button; otherwise the app shows only the token field.
2. The app makes a random `state` and `code_verifier`, listens on `127.0.0.1` on a free port, and opens the browser at `https://<domain>/connect?port=…&state=…&challenge=…&client=…&system=windows`. `challenge` is the SHA-256 of the verifier; `client` is its `X-Client` id.
3. Not signed in yet: the page goes through Google first and comes back. A new user gets an account here (21.1).
4. The page shows which account it is (with **Not you? Sign out**), a name for the computer that can be changed ("Windows computer"), and **Allow** and **Cancel**.
5. **Allow** makes a one-time code and sends the browser to `http://127.0.0.1:<port>/callback?code=…&state=…`. **Cancel** sends `error=cancelled` there instead.
6. The app checks `state`, shows "Connected, you can close this tab" in the browser, and sends the code and verifier to `POST /api/v1/connect/token`. The reply holds the token and the account id.
7. The token goes straight to the keychain.

- The server builds the redirect address itself from the port number. It never takes an address from the request.
- A code works once, for 5 minutes, and only with its verifier. Only the hashes are stored.
- The app listens on `127.0.0.1` only, takes one answer, and stops after 5 minutes or **Cancel**.
- The token it replaces is removed when the new one is first used, so a sign-in that fails leaves the computer connected.
- With 10 tokens already, the page says to revoke one first.

### 21.4 What it adds

| Where | Addition |
|---|---|
| Database (additive) | `accounts.google_sub TEXT UNIQUE`; `tokens.client` (the `X-Client` of a token made by sign-in); a `connects` table (`code_hash`, `account_id`, `challenge`, `client`, `name`, `system`, `created_at`), rows removed after 5 minutes |
| API | `GET /api/v1/server` and `POST /api/v1/connect/token` (`{code, code_verifier}` gives `{token, account}`; a used, old or wrong code is `400`). Neither needs a credential |
| Web | `/auth/google`, `/auth/callback`, `/connect`. On `/connect`, `form-action` in the security policy also allows `http://127.0.0.1:*`, or the browser blocks the redirect |
| Admin | **Registration open** |
| App | new `src-tauri/src/sign_in.rs` (needs `sha2`): ask `/api/v1/server`, listen, open the browser, exchange the code. **Sign in with browser** first, the token field under **Use a token instead**. A server without it shows only the token field |
| Secrets | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` |
| Tests | wrong `state`, `nonce`, audience, expired or unverified token; wrong verifier; used and expired code; **Allow** without the server's `Origin`; a redirect to `127.0.0.1` tried on Windows and Mac |

**Google setup:** a project with an external OAuth consent screen (scopes `openid`, `email`), a web OAuth client, and the app set to **Published**. Showing the app's name and logo needs [brand verification](https://developers.google.com/identity/protocols/oauth2/production-readiness/brand-verification) and a domain you have verified. Check at the time whether an app asking only for the email address shows an "unverified app" warning or has a user cap without it; this was not confirmed.

## 22. Open questions

| # | Question | Assumed here |
|---|---|---|
| 1 | Which domain? Needed before release, and it becomes the app's default | To be chosen |
| 2 | Name of the app's repository? Needed for `/download` and the homepage | To be chosen |
| 3 | Are these limits right (20 000 characters a note, 20 backups, deleted notes for 7 days)? The owner set 5 notes, 500 writes a day and 50 accounts on 2026-12-13 | Yes |
| 4 | Are the app's identifier and keychain names (19.1) right? | Yes |
