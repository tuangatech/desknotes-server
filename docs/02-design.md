# Desktop Kit Server: Design

**Status:** draft; steps S1 to S5 are built (S5.6 open) and on staging, with the reminder kind and the fixed Focus and Reminders notes; the usage ping is also in production, the server is not · **Owner:** Tuan · **Last updated:** 2026-12-27

The [spec](01-server-specs.md) says what the server does. This document says how it is built; the order of work is in the [implementation plan](03-implementation-plan.md). Where the two disagree about behaviour, the spec wins. Choices marked **(proposed)** are open to change.

---

## 1. What shapes the design

| Constraint | Consequence |
|---|---|
| Runs on Cloudflare's free plan: 10 ms CPU a request, 100 000 requests and 100 000 D1 rows written a day, 500 MB a database | Little work per request, few rows per write, hard limits per account |
| One person runs it | One deployable, one database, no servers to patch, nothing that needs on-call work |
| Typed text must never be lost | Every replaced text that matters is kept; errors are reported so that clients retry |
| The desktop app and the web page are built to one API | Paths, headers, replies and `ETag` behaviour are fixed by spec sections 6 and 8 |
| Tens of accounts, not thousands | Simple queries are enough. No cache layer, queue or sharding |

## 2. Key decisions

| Decision | Why | Not chosen |
|---|---|---|
| One Worker for API, pages, admin and jobs | One thing to deploy and roll back; shared rules | Separate services: more moving parts, no scaling need |
| One D1 database for all accounts | Simple migrations, admin totals in one query | A database per account: the free plan allows only 10 |
| Optimistic concurrency on a version number | D1 has no interactive transactions, and clients send `base_version` | Durable Objects as a lock per note: not needed at this write rate |
| Last save wins, replaced text kept as a backup | Nothing to merge, and the clients stay simple | Server-side merge or CRDTs: needs base texts and a more complex client |
| Polling with `ETag`, interval set by the server | Simple clients; the server can slow everyone down | WebSockets or push: needs Durable Objects and client work |
| Random opaque tokens, stored as SHA-256 | Revocable at once | JWTs: hard to revoke, nothing gained with one server |
| Server-rendered pages with a little script | Small, fast on a phone, escaping in one place | A single-page app: more code for three screens |
| SQL by hand, no ORM | The concurrency rules depend on exact statements | ORM: hides what runs, adds CPU time |
| Note text and titles encrypted in the database, with a key held as a Worker secret | A copy of the database alone shows no notes | Plain text: a leaked copy is readable. End-to-end: the web page and a lost key would need a different design |
| Location from Cloudflare's `request.cf` | Free, no extra call, and no IP address goes to anyone else | An IP location service: sends users' addresses to a third party, adds time and a limit |

## 3. Architecture

```mermaid
flowchart LR
    subgraph clients["Clients"]
        app["Desktop app<br/>Windows, Mac<br/>bearer token"]
        web["Browser, iPhone<br/>session cookie"]
        adm["Admin's browser<br/>session cookie"]
    end

    subgraph cf["Cloudflare"]
        edge["Custom domain<br/>TLS, rate limiting rule"]
        assets["Static assets<br/>CSS, scripts, icons"]
        subgraph worker["Worker (one deployable)"]
            mw["Middleware<br/>limits, auth, Origin, headers"]
            api["Notes API<br/>/api/v1"]
            pages["Web and account pages"]
            admin["Admin pages"]
            rules["Domain rules<br/>saving, pruning, limits"]
            data["Data layer<br/>every query scoped by account"]
            job["Daily job"]
        end
        rl[("Rate limit<br/>binding")]
        d1[("D1 (SQLite)<br/>accounts, tokens, settings,<br/>notes and backups (encrypted)")]
        cron["Cron Trigger<br/>03:00 UTC"]
    end

    gh["GitHub Releases<br/>(tuangatech/desknotes, public)"]

    app --> edge
    web --> edge
    adm --> edge
    edge --> assets
    edge --> mw
    mw --> rl
    mw --> api & pages & admin
    api & pages --> rules
    rules --> data
    mw & admin --> data
    cron --> job --> data
    data --> d1
    web -. "download installer" .-> gh
```

### 3.1 Parts

| Part | Choice | Does |
|---|---|---|
| Runtime | Cloudflare Workers, TypeScript (strict) | Everything that runs |
| Routing and HTML | Hono, with its escaping templates | The server's only runtime dependency |
| Browser code | TypeScript in `client/`, bundled by esbuild into `public/`; CodeMirror for typing a note | The note pages (section 4.7) |
| Database | D1, plain SQL, Wrangler migrations | All state |
| Encryption | Web Crypto, AES-256-GCM | Note text and titles, before they reach D1 (section 8.5) |
| Location | `request.cf` | Country and region of each request (section 4.4) |
| Static files | Workers static assets | Served without running the Worker, and not counted as requests |
| Rate limit | Workers rate limiting binding | 120 a minute per account; by IP address before signing in. Approximate: it counts per Cloudflare location, and loosely (section 9.1) |
| Jobs | One Cron Trigger | The daily clean-up |
| Tests | Vitest with `@cloudflare/vitest-plugin` | Runs inside the Workers runtime against a local D1 |

No Durable Objects, KV, R2 or queues in version 1.0.

### 3.2 Code layout

```
desknotes-server/
├── wrangler.jsonc · package.json · migrations/
├── src/
│   ├── index.ts      fetch and scheduled handlers
│   ├── settings.ts   every setting's default and allowed range
│   ├── http/         middleware: limits, auth, Origin, headers, errors
│   ├── auth/         tokens, keys, invitation codes, session cookie
│   ├── api/          /api/v1
│   ├── web/          public, note and account pages, export
│   ├── admin/
│   ├── jobs/         daily clean-up
│   ├── notes/        saving and pruning rules: no Cloudflare or Hono imports
│   └── db/           all SQL, and the encryption of note text
├── client/           the browser code of the pages, bundled into public/app/
├── public/           styles, list.js, focus.js, invite.js, icons, manifest, _headers
├── scripts/          build, invite, seed, contract
├── ping/             a separate Worker and database, not part of Desktop Kit (ping/README.md)
├── tests/
└── docs/
```

Three rules keep it testable and safe:

1. `notes/` is pure: text in, decision out. The clock is a parameter.
2. SQL lives only in `db/`. Every function on notes or backups takes the account id as its first argument. The scripts that write to a database with `wrangler` are the exception.
3. The account id comes from the credential, never from the path or body.

## 4. Request handling

### 4.1 Pipeline

| Order | Step | Refuses with |
|---|---|---|
| 1 | Body size (1 MB) | `413` |
| 2 | Credential: a token or the session cookie. Check the format (and a cookie's signature) first, so malformed junk costs no database read. A well-formed token that is wrong costs one indexed read, before the rate limit, because the limit is by account. A request with an `Authorization` header is judged by it alone | `401`; a web page sends the browser to `/signin` |
| 3 | Rate limit, by account id, or by IP address before signing in | `429` |
| 4 | Account state | `401` on the API; a suspended account keeps export and delete on the web |
| 5 | `Origin` on cookie writes and on every form; content type on `PUT` and `PATCH` | `403`, `415` |
| 6 | Handler | |
| 7 | Security headers, and `Cache-Control: no-store` on anything personal | |

One error handler turns every thrown error, database quota errors included, into a `503` with a JSON body. It never turns into a `4xx`, because the app stops retrying a text on most `4xx`.

The list and note reads make one `batch` call to D1 after authentication: the data, the `presence` rows and, when stale, the settings. Settings are kept in the Worker's memory for 60 s, so a change takes up to a minute to take effect.

### 4.2 Credentials

| | How it works |
|---|---|
| Token and account key | 32 random bytes; only the SHA-256 is stored and looked up. A slow password hash is not needed for a random 256-bit secret |
| Session cookie | `__Host-session` = `v2`, account id, `session_version`, time of sign-in, expiry, the sign-in's random id (16 bytes, base64url), and an HMAC-SHA-256 with `SESSION_SECRET` (at least 32 characters, or every cookie request is a `503`). `HttpOnly`, `Secure`, `SameSite=Lax`, 30 days, renewed once it is a day old. Renewing, and **New account key**, keep the time and the id of the sign-in (8.6) |
| Sign out everywhere | `session_version + 1` |
| Sign out | The cookie is cleared, and the sign-in it came from is recorded as revoked (below) |

No session table: a cookie is valid if its signature holds, it has not expired, its version matches the account row, which is read on every request anyway, and its sign-in is not on the revoked list.

**Revoked sign-ins** (migration 0004, step S5.7; keyed by session id since migration 0006). `POST /logout` adds a row `(account_id, session_id, expires_at)`: the id is made when the key or link is used, is in the cookie, and stays the same when the cookie is renewed, so one row ends the cookie and every renewal of it. The query that reads the account on every request also tests for the row, so there is no extra call. Each sign-in has an id of its own, so signing in again in the same second as a sign-out, or twice in one second, is not affected by the row (until 0006 the row was keyed by the time of sign-in, and a script that signed in, out and in again within a second was refused). `expires_at` is 30 days after the sign-out, the longest any cookie made before it can live: a copy that a thief renewed just before the user signed out is covered, and one made after is refused at once. The daily job removes rows past it, and the account's removal takes them with it. A cookie that is not ours or has expired records nothing. Without this, a copied cookie would stay valid for up to 30 days after the user pressed **Sign out**. Migration 0006 changed the cookie from `v1` to `v2` and made the table again, empty: every cookie made before it is refused, and its owner signs in once more.

The HMAC key of `SESSION_SECRET` is imported once per Worker instance and kept, as the note keys are (8.5). It is not personal data.

### 4.3 Accepting an invitation

A link must work once, even if two requests arrive together. Three statements run as one `batch`, which D1 executes as a transaction: the first makes the account active (or replaces its key), signs everyone out and takes the code's row as its condition; the second adds the `main` note; the third deletes the invitation. The SQL is in [`src/db/invites.ts`](../src/db/invites.ts).

No row returned by the first means the link was used, replaced or expired, and nothing changed. The same path serves **New link** for a lost key.

### 4.4 Where users are

Cloudflare works out where each request comes from and puts it on `request.cf`, on every plan ([Cloudflare's page](https://developers.cloudflare.com/workers/runtime-apis/request/)). So there is no location service to call, no IP address is sent to anyone else, and the server stores none.

- **Kept:** country (two letters) and region. Not the city, latitude, longitude or postal code. Either can be missing. The `city` column stays in the table, always empty; a later migration can drop it.
- **Not in the log.** The Worker's line of each request holds no location: with the account id on every line, a week of lines would be a history of where each person was, against the next bullet.
- **On the account:** the location of its latest request, written together with `last_seen_at`, at most hourly, so it costs no extra row write. The latest one only, no history.
- **Shown to:** admins, as counts by country and region and per account. It is part of the user's export, and the privacy page says that it is kept.

In step S0 all three were filled in for a home connection. It is where the network connection comes out: a VPN or a mobile network can put someone somewhere else.

### 4.5 Settings and limits

| What | Kept in | Changed by |
|---|---|---|
| Default and allowed range of each admin setting ([spec 10.3](01-server-specs.md#103-settings)) | `src/settings.ts`, in git | A deploy |
| A value an admin changed | The `settings` table, with a row only for what differs from the default | `/admin/settings`: in effect within a minute, no deploy |
| Tokens an account | `src/settings.ts` | A deploy |
| Requests a minute | `wrangler.jsonc` (`ratelimits`) | A deploy |
| Worker and database names, routes | `wrangler.jsonc` | A deploy |
| Account and database ids | `wrangler.local.jsonc`, not in git | By hand |
| `SESSION_SECRET`, `NOTE_KEY_1`, `ADMIN_EMAILS` | Worker secrets; `.dev.vars` locally | `wrangler secret put` |
| `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD` (8.6) | Worker secrets; not used locally | `wrangler secret put` |
| Names of the secrets the code uses | `wrangler.jsonc` (`secrets.required`, in each environment), and `wrangler.dev.jsonc` for `npm run dev` | A deploy |

`secrets.required` gives the secrets their types without `.dev.vars`, which CI does not have. Only the names listed there are read from `.dev.vars`, so a new secret is added to it with the code that first uses it. The deploy configuration lists `SESSION_SECRET` and `ADMIN_EMAILS`, not the note keys: after a key rotation the old one is deleted, and a deploy that required it would fail (8.5). `npm run dev` therefore uses `wrangler.dev.jsonc`, the same configuration with `NOTE_KEY_1` listed too, so that `.dev.vars` supplies it; `tests/config.test.ts` fails if the two files differ in anything else. `ADMIN_EMAILS` holds addresses separated by commas or spaces.

Not a YAML file: it would be built into the Worker at deploy, so changing it would still need a deploy, and it would need a parser.

### 4.6 Account pages and export

Choices the spec leaves open, the simplest safe one each.

| Topic | Built |
|---|---|
| Asking before something destructive | Revoke, **New account key** and **Sign out everywhere** show their warning in a `<details>` that must be opened before the button. No script and no dialog. **Delete account** asks for the word, in any case |
| Token names | 1 to 32 characters, any script; line breaks and runs of spaces become one space |
| After signing in | `/notes` |
| Terms and Privacy Policy | The invitation page links to `/terms` and `/privacy`, both marked as drafts until the owner approves them (step S6) |
| Suspended account | Signs in and out, downloads its data, deletes itself |
| Deleting account | Sees the date, cancels (not after an admin's delete) and signs out. No export. The date is 7 days on; after an admin's delete it is now, so the next daily run removes the account (step S5). The page says the date only; the privacy page says the figure of 12.5 |
| `GET /account/export` | The account (with its location), its computers without token hashes or ids, and every note without its text or title, with its number of backups |
| Backups in the export | 5 at a time, oldest first: `?after=<last id>`, and `next` is `null` at the end |
| Wrong `Origin` with a cookie | `403` |

### 4.7 Note pages

How [spec 9.3 to 9.5](01-server-specs.md#93-all-notes) is built.

| Topic | How |
|---|---|
| Who draws | The Worker sends the page with its data as JSON in a `<script type="application/json">`, escaped; the page's script draws it. Changes go through `/api/v1` with the cookie |
| Focus and Reminders cards | My desk reads and decrypts the text of Focus and Reminders notes only, and sends it with the page, so a card needs no extra request. The API's list still never reads text. The server draws the two fixed cards empty and the script fills them; no record is made for them |
| Reminder times | Read in the browser: `client/schedule.ts` is the app's `src/schedule.ts` with type fixes only, and `client/reminder.ts` picks the next reminder. The server never reads them. The **+ Reminder** form writes its line with `client/reminder-choice.ts`, copied the same way |
| Editor | CodeMirror 6, with the first line styled as the heading. A Focus is edited in a plain textarea |
| Build | `npm run build` bundles `client/` with esbuild. `wrangler.jsonc` runs it (`build.command`) before `dev` and `deploy`. The bundles are not in git |
| Editor's styles | CodeMirror adds a `<style>` element, which the policy of section 8.3 refuses. The note page gets a new nonce on every reply, allowed by `style-src` and given to the editor Checked in a browser on a local server |
| Kept in the browser | Drafts and Focus clocks under `{account}:…`, removed on signing out, as both hold note text |
| Focus settings | Task time and characters in a task, on the account row (`focus_tasks` is no longer used; a stored length that is no longer a choice reads as the default), sent with the page. The account page changes them with a form, like its other actions; the app with `PUT /api/v1/focus` |
| Shared rules | `list.js` and `focus.js` are plain scripts in `public/`, not bundled, so that the app can copy them |
| Saving and polling | `client/sync.ts` has no DOM: it is tested with the server's replies scripted |
| Another account in the browser | Every call carries `X-Account` ([spec 6.1](01-server-specs.md#61-rules-for-every-call)) |
| Changes elsewhere | The list page reloads itself when the list differs, without `X-Active`. A note page gets new text by polling; a new colour or new Focus settings show on the next load |

### 4.8 Admin pages

How [spec 10](01-server-specs.md#10-admin-pages) is built.

| Topic | How |
|---|---|
| Who gets in | A signed-in, active account whose address is in `ADMIN_EMAILS`, signed in within 12 hours. Anyone else gets the reply of a path that does not exist. Cloudflare Access sits in front of `/admin` as well, and the Worker checks its token (8.6) |
| Forms | Plain forms with the `Origin` check; each action sits in a `<details>` that must be opened first. An admin cannot suspend or delete their own account |
| Queries | `db/admin.ts`, the only SQL across accounts. It selects no text or title |
| Log | One line for each action and each changed setting, written in the same batch as the change |
| Settings | Only what differs from the default is stored. One value out of range saves nothing |
| Database size | From the result of a query (`meta.size_after`) |
| Last daily job | The `daily_job_at` row of `settings`, which the job of step S5 writes. Until then the line warns |
| Rows under an older key | `countOlder` of `jobs/reencrypt.ts`, run when the page is opened and only while a newer `NOTE_KEY_n` is set (two scans, over rows and not text). The line is left out while only key 1 exists |
| Estimate of requests | `notes/estimate.ts`, used by the server and by the page's script |
| 2ndDesktop usage | A second D1 binding, `PING_DB`, to the database of the ping Worker (`ping/`). `db/ping.ts` only reads it. If it cannot be read, that page says so and the rest work. The days that reached the ping's daily ceiling come from its `ping_cap` table; the limits are in `ping/src/ping.ts`, which both Workers import. The chart is SVG drawn by the server, as the policy refuses inline styles |

## 5. Data model

The schema is in [`migrations/`](../migrations), which is the one source; this section says what each table is for and what is not obvious in it.

| Table | Holds |
|---|---|
| `accounts` | One row for each person: the email (lowercase, set by an admin), the hash of the account key (`NULL` while invited), the state (`invited`, `active`, `suspended`, `deleting`), `suspended_at` and `delete_after` and `deleted_by` (kept apart from the state, so that cancelling a delete cannot lift a suspension), the count of writes today and the UTC day it counts, `session_version`, the time the terms were accepted, the latest location (country and region; `city` stays empty), the Focus settings (`NULL` while the default applies), `created_at`, `last_seen_at` (written at most hourly) |
| `tokens` | One row for each computer: the SHA-256 of the token, an id used to revoke it, a name, app version and system, `last_used_at` (at most hourly) |
| `invites` | One-time links, by the hash of the code; at most one for each account |
| `presence` | Which clients were in use lately, for the polling interval |
| `notes` | `(account_id, uid)` as the key; the text and title **encrypted** (8.5); `chars`, because SQL cannot read the text; `version`, +1 on every change of the text; colour; kind (`note`, `focus` or `reminder`, checked in code: migration 0005 dropped the database's own check, and replaced the column instead of rebuilding the table, because a rebuild would have deleted every backup); `deleted_at`; `size`, the stored bytes |
| `backups` | The text a save replaced, encrypted, with its version and times; removed with its note |
| `settings` | Only what differs from the default, and when the daily job last ran |
| `admin_log` | One line for each admin action; no foreign key on purpose, so the record stays |
| `revoked_sessions` | Sign-ins ended by **Sign out** (4.2); migration 0004, by session id from 0006 |

- Every main query is served by a key or an index: token by hash, account by key hash, notes by `(account_id, uid)`, backups by `(account_id, note_uid)`.
- `content` and `title` hold encrypted text, so SQL can copy them but not read them. That is why `chars` is stored. `size` counts what is stored, about a third more than the text.
- Deleting an account row removes everything it owns through the cascades. `admin_log` has no foreign key on purpose, so the record stays.
- Migrations are additive, so an older Worker keeps running on a newer database.
- A new state cannot be added to the check on `status` without rebuilding the table, which is risky with the cascades. A later state, such as deactivated, gets its own column, as `suspended_at` has.

## 6. Saving

### 6.1 Concurrency

Several Workers can run at once and D1 has no interactive transactions, so the server does not lock. It writes only if the note is still at the version it read:

```
save(account, uid, content, base_version, device, kind), at most 3 tries:
    max_writes_day writes already made today: 429
    cur = SELECT … FROM notes WHERE account_id = ? AND uid = ?
    check the storage limit if the text grows
    if no row:
        blank text: 404 if base_version > 0, else {version: 0}
        encrypt content and title
        DB.batch([
            INSERT INTO notes (…) SELECT … WHERE (SELECT COUNT(*) FROM notes
                   WHERE account_id = ? AND deleted_at IS NULL) < max_notes
                   AND (SELECT COUNT(*) FROM notes WHERE account_id = ?) < 3 * max_notes
                   ON CONFLICT (account_id, uid) DO NOTHING,
            count the write on the account
        ])
        stored: done.  At either count: 409.  Otherwise another request made it: try again
    else:
        old = decrypt(cur.content)                  -- a failure is a 503, nothing written
        content equals old: return the current version
        keep = worth_keeping(cur, old, content, base_version != cur.version)     -- spec 7.1
        encrypt content and title
        DB.batch([                                  -- one transaction
            if keep: INSERT INTO backups (…) SELECT … FROM notes
                     WHERE account_id = ? AND uid = ? AND version = ?,
            UPDATE notes SET content = ?, title = ?, chars = ?, version = version + 1, device = ?,
                   updated_at = datetime('now'), deleted_at = NULL
                   WHERE account_id = ? AND uid = ? AND version = ?,
            if keep: the pruning of 6.2,
            count the write on the account
        ])
        the UPDATE changed a row: done.  Otherwise try again
3 tries used: 503
```

| Guarantee | Why it holds |
|---|---|
| A replaced text is backed up exactly when the update happens | Both statements test the same version, in one transaction |
| Two creates cannot pass the note limit | The count and the insert are one statement. The fixed `focus` and `reminders` notes (`src/notes/fixed.ts`) are not counted, and are inserted whatever the count |
| A retry after a lost reply is harmless | The same text is a no-op |
| The daily write limit cannot be passed by requests that arrive together | Every statement of a save, colour change or delete that changes something is conditional on the account having writes left, and the statement that counts the write is last in the same batch (`src/db/writes.ts`: `writesLeft`, `countWrite`). D1 runs one batch at a time, so each sees the count as the one before it left it. A delete puts the count first, because it counts only a live note, and its update takes away what that count has just added with `changes()`. A request that finds nothing changed reads the count again to say `429` or not |

Accepted looseness: the storage limit is read before the write, so parallel requests can pass it by a few. The daily write limit is read first as well, to refuse early and without work, but it is the conditional statements above that hold it. A write refused at the limit counts nothing. As before, a save that stores nothing for another reason (the note limit, or the note changed under it and is tried again) may still be counted.

Version 1.0 has no restore: a deleted note comes back only when changed text is saved to it, and backups are read through the export.

### 6.2 Pruning

Both statements run only in a batch that added a backup, and are in [`src/db/pruning.ts`](../src/db/pruning.ts). A backup is **protected** if it is the first one of its day, for the last 7 days (spec 7.4).

- **Count**, for one note: rank the backups by newest first, then protected, then id descending; delete those beyond `max_backups`.
- **Size**, for one account: the same order over all its backups, with a running total of `size`; delete those past the bytes allowed, except each note's newest.

Age is handled by the daily job.

`notes/pruning.ts` states the count and size rules as plain functions; a test holds the statements to them.

## 7. Sync

- The list `ETag` is a hash of the whole reply, so a change to a note, a colour, a setting or the Focus settings changes it. A note's `ETag` is its version. Cloudflare may make it weak (`W/"…"`) on the way out, so the server ignores `W/` when comparing.
- An unchanged reply is a `304`. It saves bytes and client work, not a request: the quota counts it.
- `X-Poll-Seconds` comes from `presence`. Writes to that table are throttled and capped (spec 8.2).
- D1 read replication stays off, so a client always reads its own write.

## 8. Security

Many people share one server and one database. Two things must hold: nobody reaches the server or the database except through the doors meant for them, and no user can reach another user's notes.

### 8.1 Who can reach what

| Who | Can reach | Cannot |
|---|---|---|
| Anyone on the internet | Public pages, `/signin`, `/invite`, `/health` | Any note, any account page, the database |
| A computer with a token | One account's notes: list, read, save, colour, delete; its Focus settings | Backups, export, the account page, admin pages, other accounts |
| A user signed in on the web | Everything of their own account | Other accounts |
| An admin, on `/admin` | Accounts: email, state, location, counts, sizes. Invite, suspend, delete, settings | Note text and titles (but see 8.6) |
| Someone with only a copy of the database | Email addresses, locations, counts, sizes, times | Note text and titles, which are encrypted; tokens and account keys |
| Whoever controls the Cloudflare account | **Everything, note text included**, by deploying code that uses the key | Tokens and account keys, which are stored only as hashes |

### 8.2 Keeping people out of the database

A D1 database has no public address and no password to guess. There are two ways in: the Worker, through its binding, and the Cloudflare account, through the dashboard, Wrangler or Cloudflare's HTTP API. So the second is guarded by guarding the login, the laptop and the code that gets deployed.

| Guard | Measure |
|---|---|
| Cloudflare login | A security key or an authenticator app as second factor, not only email; backup codes kept offline. The same for the mailbox that can reset the password. The login also opens the owner's other Cloudflare account, so one stolen login loses both |
| Access to the account | No other members. No global API key and no API token unless something needs one; then only the permissions it needs |
| Deploying | By hand from the owner's laptop. CI holds no Cloudflare credential |
| The laptop | Disk encryption and a locked screen: `wrangler login` leaves a credential on it |
| GitHub | Second factor on the login: the code there is what gets deployed |
| The encryption key | A Worker secret. The only other copy is in the owner's password manager, never in the project folder or git |
| Copies of data | No export of production is committed to git. The weekly copy of 12.5 goes to `weekly-backup/`, which git ignores, on the owner's encrypted laptop; the script refuses a folder in the project that git does not ignore. Staging and local development hold test data only, with their own secrets |
| Extra addresses | `preview_urls` off: preview addresses run old versions against the production database. `workers_dev` off once the domain is in use, so that nothing goes around the domain's rules |

D1 encrypts data at rest and in transit ([Cloudflare's page](https://developers.cloudflare.com/d1/reference/data-security/)). That protects against someone reaching Cloudflare's disks or cables, not against someone signed in to the account. The server's own encryption of note text comes on top (section 8.5).

### 8.3 Keeping people out of the server

| Attack | Measure |
|---|---|
| Guessing a token or key | 256 random bits, so there is no lockout. Rate limited all the same |
| Signing up uninvited | There is no sign-up. A link works once, for 7 days. Whoever opens it first gets the account, so it is sent only to that person |
| Stolen token or key | Token: revoke it on the account page. Key: **New account key** signs out every browser. Admin: suspend, or revoke all tokens |
| SQL injection | Values reach SQL only as bound parameters. No SQL is built from strings. A uid must match `[a-z0-9-]{1,36}` |
| Script injected into a page | Note text only goes into the editor, a `<textarea>`, `textContent` or escaped HTML, never into markup. No inline scripts; the Content Security Policy below refuses them |
| Another website acting as the user | A state-changing request with a cookie, and the forms on `/signin` and `/invite`, must carry the server's own `Origin`; the cookie is `SameSite=Lax`. No CORS headers are sent, so other sites cannot read replies |
| Flooding | Rate limit binding (120 a minute per account, by IP address before signing in), size, write and storage limits; accounts are made by hand |
| A bad dependency | As few as possible, lockfile committed, Dependabot and `npm audit` |

**Headers.** On every reply of the Worker: `Content-Security-Policy: default-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'`, `Strict-Transport-Security` (`max-age=31536000`, and `includeSubDomains` once the domain is attached, step S6), `X-Content-Type-Options: nosniff`, `Referrer-Policy: same-origin`. Not `no-referrer`: under it a browser sends `Origin: null` with a form post, which the `Origin` check refuses. Static files do not pass through the Worker, so their headers are set in `public/_headers`; a test holds the two the same.

**Secrets.** `SESSION_SECRET`, `NOTE_KEY_1` and `ADMIN_EMAILS`, set with `wrangler secret put`; locally in `.dev.vars`, ignored by git. None in the repository.

**Logs.** Cloudflare's automatic invocation logs are **turned off**: they record the full address and the request headers, the caller's IP address among them. The Worker writes its own line instead: route pattern, status, time and account id. No location (4.4). Never a token, account key, invite code, cookie, IP address or note text. Cloudflare keeps logs at most 7 days. The numbers about where users are come from the database.

### 8.4 Keeping one user away from another's notes

The risk is not a clever attack but one forgotten `WHERE`. So several layers each have to fail:

1. **The account comes from the credential.** A token's hash or a cookie's signature gives the account id. No path, query, header or body can name an account.
2. **Keys include the account.** A note is `(account_id, uid)`, so two users can both have `main`, and another user's uid finds nothing. A backup cannot be attached to another account's note.
3. **Backup ids are the weak spot**, being plain numbers in the address. Every query on them is `WHERE id = ? AND account_id = ?`, and another account's id is `404`, the same as one that does not exist.
4. **The code makes the mistake hard.** SQL lives only in `db/`. Every function there that touches notes or backups takes an `AccountId`, a type that only the sign-in code can make, so passing a string from the request does not compile. Queries across accounts (admin totals, the daily job) sit in their own files and never select `content` or `title`.
5. **Nothing personal is shared between requests.** A Worker instance serves many users one after another. No account's data is kept in a variable outside the request, nor in Cloudflare's cache; only the settings are. Personal replies are `Cache-Control: no-store`.
6. **Tests prove it.** Two accounts try every route with each other's ids. The test lists the router's routes and fails when one has no such case, so a new route cannot skip it.

In the clients, web drafts are stored under the account id and removed on signing out, and the app keeps the account id in every local file (spec section 2.3), so a shared computer does not mix two people's notes.

### 8.5 Encryption of note text

The server encrypts note text before it reaches D1, and decrypts it after reading.

| | How |
|---|---|
| What | The text and the title of every note and backup. The rest stays readable, because the server queries it: email addresses, locations, colours, character counts, sizes and times |
| Cipher | AES-256-GCM through Web Crypto, which is built into Workers. A new random 12-byte IV every time |
| Stored as | base64 `TEXT` of: 1 byte with the key number, the IV, then the ciphertext with its 16-byte tag. Empty text is stored as `''` |
| Tied to its owner | The account id, the note uid and the field (`text` or `title`) are authenticated with it. The account id used to decrypt is the one from the credential, so bytes read from another account by mistake do not decrypt. A note and its backups use the same field name, so SQL can copy one into the other |
| Key | `NOTE_KEY_1`: 32 random bytes, a Worker secret. Staging and local development have their own |
| When it fails | A missing or wrong key, or damaged data, is a `503`. Nothing is shown as empty and nothing is overwritten |

- **Losing the key loses every note and backup.** Cloudflare does not show a secret again, so the key goes into the owner's password manager before the first real note.
- **Replacing the key:** add `NOTE_KEY_2`. The Worker writes with the highest number and reads with whichever the bytes carry. The daily job re-encrypts the old rows (12.1), a few at a time, then the old secret is removed. Keep the old key in the password manager for as long as Time Travel can bring those rows back (7 days on the free plan, 30 on the paid one).
- **It protects against** a copy of the database getting out: an export, a look in the D1 console, a stolen API token that reaches only D1, a query gone wrong.
- **It does not protect against** whoever controls the Cloudflare account, who can deploy code that uses the key. It is not end-to-end encryption.

It is `TEXT` and not `BLOB` because D1 gives a `BLOB` back as a JavaScript array ([Cloudflare's page](https://developers.cloudflare.com/d1/worker-api/)), which costs far more CPU time (section 9.1).

### 8.6 What the owner can see

- **Notes are not end-to-end encrypted.** They are encrypted in the database, but whoever controls the Cloudflare account can still read them with code that uses the key. The privacy page says so.
- **An admin can take over an account** by issuing **New link** and opening it. It is not silent: the user is signed out everywhere on the web and their key stops working, and the admin log records it (from step S4). The account page also shows when the key was last replaced by a link.
- Admin pages ask for a sign-in less than 12 hours old, so a long-lived session on an old device is not an admin session.
- **A second factor for the owner.** An admin's account key is one factor, and **New link** can take over any account. `/admin` is also behind **Cloudflare Access** (free up to 50 users): one more login, with a second factor, before the Worker sees the request. The `ADMIN_EMAILS` check stays, and the Worker refuses an admin request that lacks Access's signed header, so a policy removed by mistake does not open the pages: it verifies `Cf-Access-Jwt-Assertion` (RS256 with the team's published keys, issuer, audience, expiry). Where `ACCESS_TEAM_DOMAIN` or `ACCESS_AUD` is not set, only a local address gets in. Access does not help against someone who controls the Cloudflare account (8.1); it covers a stolen key.

### 8.7 If something goes wrong

| Event | Do |
|---|---|
| A user's token or key leaks | Revoke the token or send a new link; the user checks their **Download my data** file |
| `SESSION_SECRET` leaks | Replace it: every web session ends |
| `NOTE_KEY_1` leaks | It opens only a copy of the database. Add the next key, re-encrypt, remove the old one |
| The note key is lost | Nothing brings the text back. Users have only what is on their computers and in their downloads |
| The Cloudflare login is compromised | Change the password and second factor, end other sessions, revoke API tokens, check members and deployed versions, replace `SESSION_SECRET` and the note key, tell the users |
| A bug showed one user another's notes | Take the route down (`wrangler rollback`), find who was affected in the logs, tell them, add the test |

### 8.8 Checked before version 1.0

- [ ] Second factor and offline backup codes on Cloudflare, GitHub and the mailbox.
- [ ] `preview_urls` and `workers_dev` off in production; invocation logs off. *`preview_urls` and invocation logs are checked by `tests/config.test.ts`; `workers_dev` goes off with the domain (S6).*
- [x] The two-account test covers every route (`tests/isolation.test.ts` compares its cases with the router's route list, so a new route without a case fails).
- [x] No secret, account id or database id in git history: `npm run check-history`, clean on 2026-12-15 (24 commits). Run it again before the repository goes private and before the tag.
- [ ] The note key is in the password manager *(yours)*; a weekly copy decrypts with that key (`npm run check-export`, run on a copy of production) *(yours)*. An export of the database shows no note text or title: checked on a staging export on 2026-12-15, none of nine known texts and titles found.
- [ ] Access in front of `/admin`; a request without its header is refused.
- [x] **Sign out** ends the session on the server: a copied cookie fails afterwards (`tests/sessions.test.ts`, 5 cases).
- [ ] The privacy page says what 8.6 says, and what location is kept. *Phrases are checked by `tests/pages.test.ts`; your reading and approval is in S6.*

What is not protected is listed in [spec section 11](01-server-specs.md#11-security-and-privacy).

## 9. Capacity and cost

All figures are estimates, except those of 9.1. Limits as read from Cloudflare's pages on 2026-12-12; check them again before release.

On its timer a quiet computer asks 12 times an hour and a busy one 120. A sleeping computer does not ask.

| 50 accounts | Requests a day (limit 100 000) |
|---|---|
| 1 computer each, never asleep | about 48 000 |
| 2 computers each, awake 8 hours | about 43 000 |
| 2 computers each, never asleep | about 62 000 |
| For comparison: 2 computers each, never asleep, always every 30 s | about 310 000 |

Assumed for each account: another device in use for 2 hours a day, and about 450 requests for saves, reading changed notes, starts, clicks and the web page.

| Limit | Free plan | Expected at 50 accounts |
|---|---|---|
| Worker requests | 100 000 a day | the table above |
| CPU per request | 10 ms | measured, section 9.1 |
| D1 rows written | 100 000 a day | 100 000 or more if every account used all 1 000 writes; far less in ordinary use |
| D1 rows read | 5 million a day | under 3 million |
| D1 size | 500 MB a database | well under, at a few hundred KB an account |
| Cron Triggers | 5 an account | 1 |

- **Worst case for writes.** A save writes about 2 rows, and about 6 when it keeps a backup and prunes. If all 50 accounts used all 1 000 writes, that is 100 000 rows with saves that keep nothing and 300 000 with destructive edits: at or over the limit. Saves would then fail with `503` until 00:00 UTC, and computers would keep their text.
- **Heaviest read.** The size pruning reads all of an account's backups. It runs only when a backup is added.
- **Storage ceiling.** If every account filled its limits (7 MB), 50 accounts would use 350 MB.
- **Levers without a new app release:** raise `poll_busy_seconds`, then `poll_quiet_seconds`; lower `max_writes_day`; stop inviting.
- **Move to Workers Paid** (9.2) when requests or rows written stay near the limit after those, CPU errors appear, or the database passes 350 MB.

### 9.1 Measured in step S0

A throw-away Worker on the free plan, with encrypted text stored as base64 (section 8.5). CPU time in milliseconds as `wrangler tail` reported it: the middle value, with the worst in brackets. Two runs, Vietnamese text with emoji, on 2026-12-14.

| Call | 20 000 characters | 100 000 characters |
|---|---|---|
| Save, keeping a backup and pruning | 3 to 4 (15) | 6 to 9 (25) |
| Read a note | 1 (3) | 4 (7) |
| Note page, the text escaped | 1 (4) | 4 (6) |
| Export 5 backups | 6 (7) | 11 to 12 (25) |
| List of 5 titles | 1 (2) | |

- **The default of 20 000 characters fits** the 10 ms limit: the middle values are 6 ms or less, though one save took 15. 100 000, the most an admin can set, does not fit reliably.
- **No request was cut off.** Cloudflare lets a Worker run over now and then, and stops it when it does so consistently ([limits](https://developers.cloudflare.com/workers/platform/limits/)).
- The throw-away code had no routing, token lookup or `presence`, so the real server will use somewhat more.
- **`BLOB` storage was rejected:** saving 100 000 characters took 13 to 21 ms, against 4 to 6 ms as base64 in the same run.
- **The rate limit binding is loose.** One steady connection was first refused after 120 calls; 300 calls over 10 parallel connections all passed.
- **`ETag`:** Cloudflare turns `"18"` into `W/"18"` when it compresses the reply.
- **Not tested:** what a client receives when the daily request or database quota is used up.

**Measured again in step S3.6**, the real server on staging, 8 to 16 calls of each with 20 000 characters:

| Call | CPU time, middle and worst |
|---|---|
| Save | 4 to 5 (12) |
| List page, 7 notes | 3 to 5 (7) |
| Note page | 3 to 5 (11) |
| `GET /api/v1/notes` | 2 to 3 (4) |

The worst values are over the limit now and then; no request was cut off. The rate limit is as loose as in S0: 300 calls over 20 parallel connections in 13 s all passed, so it is no protection against a burst.

### 9.2 The paid plan

**Workers Paid** is at least $5 a month for one account and includes D1. Figures as read on 2026-12-14 from Cloudflare's pages for [Workers](https://developers.cloudflare.com/workers/platform/pricing/), [D1](https://developers.cloudflare.com/d1/platform/pricing/) and [D1 limits](https://developers.cloudflare.com/d1/platform/limits/).

| | Free | Paid: included | Paid: beyond that |
|---|---|---|---|
| Worker requests | 100 000 a day | 10 million a month | $0.30 a million |
| CPU time | 10 ms a request | 30 million ms a month; a request may take 30 s by default | $0.02 a million ms |
| D1 rows written | 100 000 a day | 50 million a month | $1.00 a million |
| D1 rows read | 5 million a day | 25 billion a month | $0.001 a million |
| D1 storage | 500 MB a database, 5 GB in all | 5 GB; at most 10 GB a database | $0.75 a GB a month |
| Time Travel | 7 days | 30 days | |

**Expected bill: $5.** By estimate, 50 accounts using all 1 000 writes every day would make 3 to 4 million requests and write up to 9 million rows a month, both within what is included. CPU time stops being a concern, large notes included (9.1).

**Decision of 2026-12-15: stay on the free plan.** There are no users, and the switch is made in the dashboard with no code change, so waiting costs nothing. What it leaves open is stated in section 14 (anyone can use up the daily quota). Move when the figures above say so, and read the next list first.

**Before upgrading**

1. **The deletion promise changes.** Removed data stays 30 days in Time Travel, not 7, so "every copy is gone within 4 weeks" becomes "within 6 weeks" ([spec 4.3](01-server-specs.md#43-states)). The privacy page changes first.
2. **A flood costs money** instead of stopping the service. Set a billing email alert. Cloudflare also has a [spending limit](https://developers.cloudflare.com/workers/platform/spend-management/), which on being reached blocks every Worker on the account.
3. **The dashboard's size warning** is set for 500 MB ([spec 10.1](01-server-specs.md#101-dashboard)); raise it.

The owner buys it in the dashboard, with `DeskNotes-Server` selected: plans are per account. No code changes.

## 10. Development environment

Everything runs on your own computer. Writing and testing code needs **no Cloudflare account, no domain and no deploy**: `wrangler dev` runs the Worker and a D1 database locally.

### 10.1 What to install

This computer (Windows 11), checked on 2026-12-14:

| Tool | Here | Note |
|---|---|---|
| Node.js | 24.12.0 | Enough: the project needs 24 or later. CI uses 26, the Active LTS |
| npm | 11.7.0 | Comes with Node |
| Git | 2.55 | |
| GitHub CLI | 2.102 | Optional |
| VS Code | installed | Any editor will do |
| Wrangler | not installed | Do **not** install it globally. It is a dependency of the project, run as `npx wrangler`, so everyone and CI use the same version |

The table is the Windows machine's. A Mac with Node 26.4 and npm 11 also passed the tests and the type check.

Nothing else is needed. Docker and a separate database are not.

### 10.2 First run

```powershell
git clone https://github.com/tuangatech/desknotes-server.git
cd desknotes-server
npm install
```

Create `.dev.vars` in the project folder, with your own values. Git ignores it.

```
NOTE_KEY_1=<32 random bytes in base64url>
SESSION_SECRET=<32 random bytes in base64url>
ADMIN_EMAILS=you@example.com
```

`ADMIN_EMAILS` names who sees `/admin`. For the other two:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
```

prints a suitable value; use a different one for each. Then make the database, make an invitation and start:

```powershell
npm run migrate:local
npm run invite -- --local you@example.com
npm run dev
```

`invite` prints a link: open it, accept it, and you are signed in. Make a token on the account page and send it as `Authorization: Bearer <token>` to `http://127.0.0.1:8099`. `npm run seed -- test@example.com` is a shortcut that makes a test account with a token, without the browser.

### 10.3 Day to day

| To | Run |
|---|---|
| Start the server, restarting on every change | `npm run dev` |
| Run the tests | `npm test` |
| Check types | `npm run typecheck` |
| Build the browser code (`dev` and `deploy` do it themselves) | `npm run build` |
| Invite, or send a new link to, an address | `npm run invite -- --local you@example.com` |
| Make the desktop app's calls against the running server | `npm run contract` |
| Apply a new migration | `npm run migrate:local` |
| Make a test account, or another token for one | `npm run seed -- test@example.com` |
| Look into the database | `npx wrangler d1 execute desknotes --local --command "SELECT email, status FROM accounts"` |
| Run the daily job now (`dev` starts with `--test-scheduled`) | `curl.exe "http://127.0.0.1:8099/cdn-cgi/handler/scheduled"` |
| Start again with an empty database | stop the server, delete `.wrangler\state`, apply the migrations again |

The commands above are for Windows PowerShell. On a Mac or Linux use `curl` and delete `.wrangler/state`. The scripts are in [`package.json`](../package.json).

`seed` and `contract` without a token only ever write to the local database. `wrangler types` writes `worker-configuration.d.ts`, the types of the bindings and the runtime, from `wrangler.jsonc`.

`--infer-origin-from-routes=false` matters. By default, local development shows the Worker the address of the first configured route instead of `127.0.0.1:8099`, and the `Origin` check of section 8 would then refuse every form.

Ignored by git: `node_modules/`, `.wrangler/`, `.dev.vars`, `wrangler.local.jsonc` (section 11.3), `worker-configuration.d.ts`.

### 10.4 What local development does not show

| Not covered locally | Where to check it |
|---|---|
| CPU time and the free plan's limits | A deployed Worker (step S0) |
| The rate limit binding: it counts per Cloudflare location, and its documentation does not say what happens locally | Deployed |
| Location: a request from your own computer has no real one | Staging |
| A phone: `127.0.0.1` on a phone is the phone itself | The staging address, which has HTTPS |
| Secure cookies: browsers differ on plain `http`. Chromium keeps `__Host-session` on `http://127.0.0.1` (tried in step S2); others are not tried. If yours does not, start with `--local-protocol https` | |

Until the app exists, the contract script of section 13 (`npm run contract`) stands in for it.

## 11. Deployment

```mermaid
flowchart TB
    dev["Developer laptop<br/>wrangler dev, local D1"]

    subgraph github["GitHub"]
        srv["desknotes-server<br/>Actions: type check, tests"]
        apprepo["tuangatech/desknotes (public)<br/>Actions: build installers"]
        rel["Releases"]
    end

    subgraph account["Cloudflare account (free plan, quotas shared)"]
        subgraph prod["Production"]
            w["Worker: desknotes<br/>custom domain"]
            db[("D1: desknotes")]
        end
        subgraph stg["Staging"]
            ws["Worker: desknotes-staging<br/>workers.dev address"]
            dbs[("D1: desknotes-staging")]
        end
    end

    user["User's computer"]

    dev -- "git push" --> srv
    dev -- "1. deploy to staging" --> ws
    dev -- "2. migrate, then deploy" --> w
    ws --> dbs
    w --> db
    apprepo --> rel
    rel -- "installer" --> user
    user -- "HTTPS /api/v1" --> w
```

### 11.1 Environments

| Environment | For | Data |
|---|---|---|
| Local | Development and tests | A local D1 file |
| Staging | Trying a migration or a release, testing on a phone, and the restore drill | Test accounts only, never a copy of production |
| Production | Users | The real database |

Staging is free, but its requests and rows count against the same daily quotas.

### 11.2 Cloudflare account and domain

The server has **its own account, `DeskNotes-Server`**, under the same login as the owner's other Cloudflare account. That keeps the daily quotas, the deploys and any trouble Cloudflare has with this service apart from anything else the owner runs. It does not protect against a stolen login, which opens both (section 8.2).

| Setting | Chosen |
|---|---|
| Database region | Eastern North America (`--location=enam`), for staging and production. Cloudflare takes it as a preference. Treat it as permanent: no way to move a database is documented |
| `workers.dev` subdomain | `desknotes-server` |
| Workers | `desknotes`, `desknotes-staging` |
| Databases | `desknotes`, `desknotes-staging` |

**There is no domain yet. Nothing has to be done today.**

| When | Address | Do |
|---|---|---|
| Building and testing (phases A to C) | `127.0.0.1`, then the free `workers.dev` address | The account has a `workers.dev` subdomain since step S0: a deploy run without a terminal registers one unasked. It can be changed in the dashboard |
| Before version 1.0 (step S6), and before anyone's app points at the server | Your own domain | Buy it and attach it |

A domain was to come first, because the app stores the server address: moving later means every user sets it up again (spec section 15). The owner accepted that on 2026-12-29 and starts on `workers.dev` (spec section 20).

**Buying it.** In the dashboard, with `DeskNotes-Server` selected, open **Register domains**, search, and buy. It needs a verified email address and a payment method, and a `.com` costs about $10 a year. Buying it there puts it on Cloudflare's nameservers, ready for the Worker. Leave auto-renew on: a lapsed domain can be bought by someone else, who would then receive the app's tokens.

**Attaching it.** Set the domain in `routes`, keep `workers_dev` off, deploy, and add the rate limiting rule. On the free plan there is one rule; it counts by IP address over 10 seconds and blocks for 10 seconds ([Cloudflare's page](https://developers.cloudflare.com/waf/rate-limiting-rules/)), so it blunts a sharp flood and no more.

### 11.3 First set-up

Needs the Cloudflare account and, before release, a domain.

```powershell
npx wrangler login
npx wrangler d1 create desknotes --location=enam
npx wrangler d1 create desknotes-staging --location=enam
```

`--location` picks the region (section 11.2). The account id and database ids do not go into git while the repository is public (spec section 18.2). Keep them in `wrangler.local.jsonc`, a git-ignored copy of `wrangler.jsonc` with `account_id` and the real `database_id` values **(proposed)**, and pass it with `-c`:

```powershell
npx wrangler d1 migrations apply desknotes --remote -c wrangler.local.jsonc
npx wrangler secret put SESSION_SECRET -c wrangler.local.jsonc
npx wrangler secret put NOTE_KEY_1 -c wrangler.local.jsonc
npx wrangler secret put ADMIN_EMAILS -c wrangler.local.jsonc
npx wrangler deploy -c wrangler.local.jsonc
npm run invite -- --url https://<domain> you@example.com
```

Save the note key in your password manager before you set it: Cloudflare will not show it again.

For staging, add `--env staging` from the migrations on, with `desknotes-staging` as the database name and the staging address. Each environment gets its own `SESSION_SECRET` and `NOTE_KEY_1`.

[`wrangler.jsonc`](../wrangler.jsonc) is the one source. At version 1.0 it differs in these ways, which `-c wrangler.local.jsonc` supplies or the step that needs it adds:

- `routes: [{ "pattern": "<domain>", "custom_domain": true }]`, and `workers_dev` `false`. Before there is a domain, no `routes` and `workers_dev` `true`.
- `triggers: { "crons": ["0 3 * * *"] }`, from step S5, in the top level **and** in `env.staging` (an environment does not inherit triggers). Staging has `routes: []` and `workers_dev` `true`.
- Each environment has its own `d1_databases`, `ratelimits` and `secrets.required`.

- `npm run invite` writes an invitation with `wrangler` and prints the link. For an address that already has an account it issues a **New link**, which is how an admin who lost their own key gets back in. `--local` does the same for the local database; without it the script uses `wrangler.local.jsonc`, and `--url` gives the address to print.
- Keep bot protection off for `/api/`: the app is not a browser.

### 11.4 Releasing a change

1. CI is green on the commit.
2. Apply migrations and deploy to staging (`--env staging`); run the contract script against it (`npm run contract -- --url <staging address> --token <token of a throw-away account>`).
3. Note the current database bookmark: `wrangler d1 time-travel info desknotes`.
4. Apply migrations to production, then `wrangler deploy` (both with `-c wrangler.local.jsonc`). Migrations are additive, so the old Worker runs on the new schema in between.
5. To go back: `wrangler rollback`. This restores the code, not the database.

Deploying stays a manual command.

## 12. Operations

### 12.1 Daily job

One Cron Trigger at 03:00 UTC (`0 3 * * *`), set in the top level and in `env.staging`. A `scheduled` handler in `src/index.ts` runs `src/jobs/daily.ts`. It is part of how the service works: without it the note limit, which counts deleted notes, locks a user out for good, and an account that asked to be deleted is never removed.

All of it is SQL, so that it fits the CPU limit. In this order, each in bounded batches (at most 500 rows a statement, repeated):

1. Expired invitations.
2. `presence` rows over a day old.
3. Notes deleted more than `deleted_days` ago. Their backups are removed first, in chunks.
4. Backups past the age rule, except the newest 3 of each note.
5. Accounts with no note text, not seen for 90 days.
6. Accounts past `delete_after`: backups in chunks, then notes, tokens, invitations, presence, and the account row last.
7. Revoked sign-ins past their expiry (4.2).

- **A budget.** A run stops cleanly after 6 rounds, each one D1 call for every step. On staging 3 rounds took 7 ms of CPU (limit 10) and 139 ms of wall time, so 6 is the safe cap on the free plan. What is left waits for the next night.
- **`daily_job_at` is written last, and only after every step ran to its end.** A run that stopped at its budget leaves it alone, so the dashboard's warning that the job is more than 2 days old stays true.
- It is safe to run twice, or twice at once: every statement removes only what is due.
- It writes one log line with counts, and no id, address or text.
- The 3 × `max_notes` limit of 6.1 clears only when the job removes deleted notes, so a user at that count waits at most `deleted_days` days.

**Re-encrypting** (8.5) is the last part of the same run (`src/jobs/reencrypt.ts`), after the deletions so that a key problem cannot hold them back. It does nothing, and costs no query, while only `NOTE_KEY_1` is set. Otherwise it takes up to `REENCRYPT_ROWS` rows (20) that are not under the highest key, notes first, then backups, and stops earlier once `REENCRYPT_CHARS` (40 000 stored characters) are used, always taking at least one row. **Measured on staging on 2026-12-15:** runs of 20 rows took 17 ms of CPU (four of them were backups of a 19 000-character note), 8 ms and 4 ms against the free plan's 10, which is why the size cap was added; wall time 150 to 200 ms. Which rows is told by the first two characters of the stored text: they hold the key number and 4 bits of the IV, so each key has 16 possible prefixes (`prefixesOf`), and SQL needs no decoding. Each row is decrypted and encrypted again in the Worker, and written back with `WHERE content = <what was read>`, so a save that landed meanwhile wins and the row waits for the next run; the version and `updated_at` stay as they were. A row that cannot be decrypted (its key is gone) is left as it is, the others are written, and the run then fails, so it shows as a failed run. This is the one step that holds note text in memory; it logs only `{done, left}`.

The run reports `reencrypted: {done, left}` in its log line while a second key is set. 

**Rotating the key**, as tried on staging on 2026-12-15 (3 runs moved about 40 rows):

1. Put the new key in the password manager, then `wrangler secret put NOTE_KEY_2` (a 32-byte base64url value, piped in so that it is never shown). Saves use it at once.
2. A night's run moves only a few rows. To finish sooner, temporarily set `crons` to `*/5 * * * *` in `wrangler.local.jsonc` (staging) or the production config and deploy; a change takes up to 15 minutes to reach Cloudflare's scheduler. Watch `wrangler tail`: the log line shows `reencrypted: {done, left}`.
3. When `left` is 0, set the schedule back to `0 3 * * *` and deploy.
4. Read a few notes. Then `wrangler secret delete NOTE_KEY_1`. Keep the old key in the password manager while Time Travel (7 days) or an older weekly copy (12.5) can still bring back rows under it.

If a row cannot be read, the run fails and the log says how many: do not remove the old key until that is explained.

**Found by the trial:** `wrangler.jsonc` listed `NOTE_KEY_1` under `secrets.required`, so the first deploy after the old key was deleted failed. The note keys are no longer listed there (only `SESSION_SECRET` and `ADMIN_EMAILS`); a Worker with no note key answers `503` at the first read or save, not at deploy. The tests declare `NOTE_KEY_1` themselves (`tests/env.d.ts`), which is why they did not notice that local development then had no key either: `wrangler dev` reads from `.dev.vars` only the listed names. Fixed with `wrangler.dev.jsonc` (4.5), checked by `npm run contract`.

### 12.2 Restore

`wrangler d1 time-travel restore DB --bookmark=<bookmark> -c wrangler.local.jsonc` (add `--env staging` for staging; `--timestamp=<time>` also works). The binding name `DB` serves for both databases. It rewinds **every account**, so it is only for damage to everyone's data; one user's lost text is in their backups, which **Download my data** includes. Writes made after that point are gone. The restored text is still encrypted, so the key of that time is needed. Clients still hold their local copies, but send only text that was not yet saved. 

**The drill, run on staging on 2026-12-15.** `time-travel info` gave the bookmark. Then a note was deleted, another note's version raised, an account added and a backup removed (accounts 5 to 6, deleted notes 7 to 8, backups 11 to 10, versions 80 to 180). `time-travel restore --bookmark` put every count back exactly (5 accounts, 19 notes, 7 deleted, 11 backups, versions 80, 172 496 bytes), the migration table too. The command came back within the one call; it was not timed. What it taught:

- The restore asks for a yes; in a script it answers yes by itself, so **never run it from a script without reading the bookmark first**.
- It prints the bookmark from just before the restore. Write it down: restoring to it undoes the restore.
- The Worker kept serving (`/health` 200) with no new deploy. Everything written after the bookmark is gone, sign-out records and daily-job time included, so a restored database may need the daily job run again.
- Take the bookmark **before** a risky migration (11.4, step 3).

**A copy into a local database.** The weekly copy of 12.5 loads with `wrangler d1 execute DB --local --persist-to <folder> --file <copy>.sql`; the counts match staging (5 accounts, 19 notes, 11 backups). `npm run check-export` decrypts it with the key from the password manager (12.5). Run the whole of it once on a copy of production before release.

### 12.3 Watching it

| What | Where |
|---|---|
| Is it up | An uptime checker on `/health`, which runs one trivial query |
| Requests, errors, CPU time | Cloudflare's dashboard, weekly at first |
| Database size, accounts and where they are, last daily job | `/admin` |
| What happened to one request | Workers Logs: the Worker's own line with route, status, time and account id (section 8.3) |

### 12.4 When things fail

| Failure | What users see | What to do |
|---|---|---|
| D1 errors or outage | `503`; computers keep their text and retry | Check Cloudflare's status page |
| Daily request quota used up | Cloudflare's error page (`Error 1027`) until 00:00 UTC, **never seen**: on 2026-12-15 the free account took 184 000 requests and 542 000 rows written in an hour without a refusal. The app treats any reply that is not the server's JSON as "try again" | Find the source in analytics, suspend it, add a rate limiting rule. Refused requests still count |
| Daily row write limit | Saves fail with `503`; reading works | Lower `max_writes_day` |
| D1 overloaded by many parallel requests | `503` from the Worker itself (`{"error":"server error"}`), a share of them while it lasts. Seen on staging with 60 parallel `/health` requests; 16 parallel ran 170 000 requests without one | None needed; the clients retry. A source that sends so many is found in analytics and rate limited |
| Bad deploy | Errors after a release | `wrangler rollback` |
| Bad migration | Wrong or missing data | Restore to the bookmark from 11.4 |
| Daily job stops | Removed data lingers, breaking the deletion promise | `/admin` shows its age; fix the trigger |
| `SESSION_SECRET` leaks | Cookies could be forged | Replace it; everyone signs in again |
| Wrong or missing note key | Reading and saving answer `503`; computers keep their text | Set the right secret again from the password manager |

### 12.5 A copy outside Cloudflare

Time Travel is inside the same account as the database. If the login is compromised, or the database is deleted, it goes with it. So a copy is kept where only the owner has it.

| | |
|---|---|
| What | `npm run export-backup` (`scripts/export-backup.mjs`): `wrangler d1 export` of the deployed database (`-- --env staging` for staging), through `wrangler.local.jsonc`, written under a temporary name and renamed once it holds the tables. The note text in it is encrypted; the emails, locations and token hashes are not, so it is personal data and is kept as such |
| Where | `weekly-backup/` in the project folder, listed in `.gitignore`, on the owner's laptop with disk encryption (`BACKUP_DIR` names another folder). One file a day, `desknotes-<date>.sql`. Never next to the note key, which stays in the password manager |
| When | Weekly, by hand or by the Task Scheduler, at a quiet hour: D1 answers no queries while it exports, which at this size is short |
| Kept | The last 2 copies of that database; the script removes older ones, and only after the new one is safe |
| Checked | `npm run check-export` (`scripts/check-export.mjs`) loads the newest copy into a database in memory, so nothing is written, and decrypts the text and title of every note and backup with `NOTE_KEY_1`, `NOTE_KEY_2`, … from the environment. It prints counts only and fails if any row cannot be read. Run in the restore drill, and now and then after it |
| The deletion promise | A removed account can remain in a copy until that copy is removed. Removal is 7 days after the request (an admin's delete: the next run), the nightly run can add a day, and a copy is kept 2 weeks, so **every copy is gone within 4 weeks** of the request (22 days at most; 6 weeks on Workers Paid, where Time Travel keeps 30 days). The privacy page and [spec 4.3](01-server-specs.md#43-states) say so before the first copy of real data is taken |

It is a copy to recover from a lost account or database, not a way to restore one user's text: that is their backups and **Download my data**.

## 13. Testing

Domain rules are tested as plain functions. Everything with SQL or HTTP runs in the Workers runtime (`@cloudflare/vitest-plugin`) against a real local D1, not a mock.

| Area | Cases |
|---|---|
| Isolation | two accounts: same uid, other account's backup id, export, tokens; nothing crosses; every route in the router has such a case; hostile strings in every input |
| Accounts | invite and accept; a used, expired or replaced link; two accepts at once; opening a link without **Accept**; each state and its effect on tokens and pages; delete, cancel, removal; a suspended account that deletes and cancels stays suspended; an admin's delete cannot be cancelled; sign out everywhere |
| Sign-in | wrong key; a key used as a token, and a token used as a key; a new key signs out other browsers; a copied cookie fails after **Sign out**, and a later sign-in works; rate limit |
| Save | create and repeated create; `ETag`/`304`; stale base makes one backup; identical text does nothing; blank unknown uid; the note and length limits, lowered limits, and revival; the title follows the text; `404` and `410`; line endings; 413, 415, 422 |
| Limits | making and deleting notes over and over never removes a deleted note early and stops at 3 × `max_notes`; the daily write limit and its reset at 00:00 UTC |
| History and pruning | every rule of spec 7.1 and its opposite; count, size and age; a flood of saves keeps each day's protected backup; newest never removed |
| Concurrency | parallel saves to one note keep every replaced text; parallel creates never exceed either note count |
| Security | every route without a credential; no token or key shown a second time; `Origin` check; a `DELETE` with a token and no content type works; hostile text is escaped; admin routes for a non-admin; headers on static files |
| Encryption | stored notes, titles and backups never hold the text; the same text twice gives different bytes; bytes moved to another account or note do not decrypt; a wrong or missing key is `503` and changes nothing; empty text; two key numbers side by side |
| Location | written at most hourly; missing fields; no city; no IP address and no location in any table or log line |
| Export | every note, deleted ones and backups included; works when suspended; refuses a token |
| Polling | alone: 300; another client active: 30; its own activity never makes it busy; 10 minutes later: 300 again; header on `304`; no `X-Client`: 30; many made-up client ids stay within 20 rows |
| Settings | bounds on the server; a change alters the list `ETag` |
| Jobs | each rule removes what is due and nothing else; a backlog larger than one run is finished by several, and only the last writes `daily_job_at`; a removed account leaves no row; a user held by 3 × `max_notes` can make a note after a run; re-encryption with two keys, and a row changed during it |
| The app's contract | a script makes the desktop app's calls (paths, headers, `ETag` strings, `DELETE` with no body, the `409`, `413` and `429` replies) against a local server or staging. CI runs it against `npm run dev` with secrets made up for the run (`scripts/ci-contract.sh`), because the Vitest tests give the Worker its keys themselves and cannot see that `npm run dev` lacks them. The daily write limit is checked on a local server only: it needs the database |
| Scripts | list, Focus and clock rules, and keeping a note in step (`client/sync.ts`), under Vitest |
| Admin | who gets in; each action and its log line; settings bounds and defaults; no note text on any page |
| Note pages | `main` first; a Focus card's task and progress; no page or route for backups or deleted notes; the nonce changes each time |
| By hand | every form in a real browser; offline then reconnect on the web page; iPhone Safari with Telex; ticking by tap; accepting an invitation on an iPhone |

## 14. Risks

| Risk | Effect | How it is handled |
|---|---|---|
| The app is built after the server | A mismatch shows late | The contract script; keep API changes additive |
| 10 ms CPU is too little for the largest note | Requests fail | Measured (section 9.1): fine at 20 000 characters, not at 100 000. Do not raise `max_note_chars` far without measuring, or pay for the plan |
| 1 000 writes a day is too few for a heavy user | Saving stops until the next day; the text stays on the computer | Watch the refusals; an admin raises the limit |
| 50 accounts at 1 000 writes a day can pass the database's daily row writes | Saves fail until 00:00 UTC; computers keep their text | Lower `max_writes_day`, or pay for the plan |
| One public address and a shared quota | Anyone can stop the service for a day | Accepted while there are no users and the plan is free (decision of 2026-12-15, 9.2). On Workers Paid it would cost money instead; see [spec section 11](01-server-specs.md#11-security-and-privacy) |
| The note key is lost | Every note and backup is unreadable, for good | A copy in the password manager before the first real note; try it in the restore drill |
| One operator, one account holding every copy | A compromised login or a deleted database loses everything | The weekly copy outside Cloudflare (12.5), checked against the key in the restore drill; users can download their data |
