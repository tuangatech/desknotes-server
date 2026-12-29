# Desktop Kit Server: Spec

**Status:** draft; steps S1 to S5 built (S5.6, the uptime check, open), with the reminder kind and the fixed Focus and Reminders notes; on staging, not in production · **Owner:** Tuan · **Last updated:** 2026-12-27

This is the server for **Desktop Kit**, a free, multi-user note service run by the author on Cloudflare. It has two repositories: this one for the server, private from version 1.0, and a public one for the desktop app (section 18).

This spec says what the server does. How it is built (architecture, data model, deployment, tests) is in the [design](02-design.md), and the order of work in the [implementation plan](03-implementation-plan.md).

Choices marked **(proposed)** are open to change. All limits and default numbers are proposals.

---

## 1. Overview

Desktop Kit keeps small notes on your screen. People are invited, install the desktop app on Windows or Mac, and read and edit the same notes on a web page, on a computer or an iPhone.

| Part | What it does |
|---|---|
| Desktop app | Small note windows on Windows and Mac (section 2). Its own repository, [tuangatech/desknotes](https://github.com/tuangatech/desknotes) |
| Server | Accounts, each account's notes, sync, backups |
| Web pages | Sign in, the notes, the account page |
| Admin dashboard | Usage numbers and account management, for whoever runs the server |

| Topic | Choice |
|---|---|
| Users | Invited people. Each account sees only its own notes; no sharing |
| Sign-in | Invite-only: an account key for the web page, a token for each computer. The server holds no passwords and sends no email. Google sign-in is version 2.0 (section 19) |
| Connecting the app | Paste a token from the account page |
| Notes | Up to **7** per account that are not deleted (admin setting). The first non-blank line is the title |
| Kinds | `note`, `focus` (a task list with clocks, no limit on tasks) or `reminder` (a list the desktop app rings). Set when the note is made, never changed. The server never reads the times of a Reminder, and rings nothing |
| Colour | One name per note, shared by all of the user's computers |
| Format | Plain text, any Unicode, at most **20 000** characters a note (admin setting). Never rendered as HTML or markdown |
| Concurrent edits | **Last save wins.** The text it replaces is kept as a backup |
| Sync | Clients ask at start and on a click (section 8.1), and on a timer the server sets (section 8.2). No live connection |
| Admin | Sees numbers and account details, never the text of a note |
| Cost | Free to users. The server starts on Cloudflare's free plan (section 14) |
| Who runs it | The author only. Running your own server is not offered |
| Source | Server: private. App: public, PolyForm Noncommercial 1.0.0 (section 18) |

**Not building:** passwords, email, teams or sharing, payments, markdown, real-time push, search, diffs, server-side merge, end-to-end encryption. Google sign-in and self sign-up wait for version 2.0. Dashboard charts, deactivating an account and the weekly export wait until after version 1.0 (section 17).

## 2. The app

The desktop app is for Windows and Mac, built with Tauri 2, in [tuangatech/desknotes](https://github.com/tuangatech/desknotes) (section 18). It is connected by pasting a token. The web page is the second client: it is how notes are read and edited on a phone. It does not show backups or deleted notes (section 9.2).

### 2.1 What it does

- One small window per note, optionally always on top, with a tray icon.
- The first line of a note is shown as its heading.
- A Focus window shows each line as a task card with a countdown clock. Clocks stay on each computer. The Focus settings (section 9.5) belong to the account, and can be changed in the app too.
- **My desk** lists the notes, opens and deletes them, and holds Settings (server address, token and Focus settings).
- It keeps a local copy of every note, so it works offline and sends the text later.
- The token is kept in the Windows Credential Manager or the macOS Keychain. All requests are made from Rust.
- While it runs, also with every window hidden, it asks for the list of notes on a timer the server sets and when a window becomes active (sections 8.1 and 8.2). It fetches only notes whose version changed. Note windows have no timer of their own.

### 2.2 With the server

- It calls `/api/v1/notes` (section 6), sending `User-Agent`, `X-Client` (an id it made once) and `X-Active` (section 8.2), and reads `account`, `client`, `focus` and `X-Poll-Seconds`.
- It takes `max_notes` and `max_note_chars` from the server (section 8.3).
- It takes the Focus settings from the list reply and keeps them for when it is offline. Changing them needs the server.
- It names the reason when a save is refused: note limit, **Account storage full**, **Too many deleted notes** (they are removed after `deleted_days`) or **Daily limit reached**. After the daily limit it stops saving only, and keeps reading.
- It links to the web page (`/notes`), to `/account` for **Get a token**, and to its own releases page.
- The service's address is filled in. The field stays, for a local server.
- It shows the server's notice and offers an update (section 8.3).

### 2.3 Switching accounts

Nothing typed under one account may be sent with another's credential.

1. The app keeps the `account` id with the address and token, **and in every local note file**. A switch that stops halfway is then caught when a copy is next loaded.
2. When connecting, it compares that id with the new token's reply. The same account: carry on.
3. Another account or address: it first sends what is unsent **with the old token**, sets aside the local copies, the cached list, the clocks and the settings of each note, and only then starts using the new one.
4. If the old token is refused, nothing is sent: the copies are set aside and the app says how many had unsent text. It is never sent with the new token.

### 2.4 Identity

| | |
|---|---|
| Product name (installer, tray, window titles) | Desktop Kit |
| Identifier, which also names the data folder | `com.tuangatech.desktop-kit` **(proposed)** |
| Keychain service and user | `desktop-kit`, `connection` **(proposed)** |

## 3. Architecture

One Cloudflare Worker serves the API, the web pages and the admin pages. One D1 database holds every account. A Cron Trigger cleans up daily. Diagrams and choices: [design, sections 2 and 3](02-design.md#3-architecture).

## 4. Accounts

### 4.1 Invitation

There is no self sign-up. An admin makes each account.

1. On `/admin/accounts`, the admin enters the person's email address. The account is `invited`, and the page shows a one-time link once: `https://<domain>/invite#<code>`.
2. The admin sends the link from their own mail or chat. The server sends nothing.
3. The person opens it and presses **Accept**, which also accepts the Terms and the Privacy Policy (the time is stored). This makes the account `active`, with its `main` note.
4. The page shows their **account key** once, to save in a password manager, and signs the browser in.

- A link works once, for 7 days. Only the button uses it up, so a mail scanner that opens the link does not.
- The code is after the `#`, which browsers do not send, so it stays out of request logs. The page's script puts it in the form that **Accept** sends.
- **Lost key:** the person asks for a **New link**. Using it replaces the key and signs out every browser. Computer tokens keep working until revoked, and the account's state does not change.
- The first account: `npm run invite -- --url https://<domain> you@example.com` writes the invitation to the database with `wrangler` and prints the link.

The email address is for the admin to know who is who. It is stored in lowercase, one account each, and only an admin can set it.

### 4.2 Account key and tokens

| | Account key | Computer token |
|---|---|---|
| For | signing in to the web page | the app on one computer |
| Looks like | `dnk_` and 32 random bytes in base64url | `dn_` and 32 random bytes in base64url |
| Made | by accepting an invitation, or **New account key** on the account page | on the account page, with a name ("Work laptop") |
| Shown | once | once |
| Reaches | everything of the account | list, read, save, colour and delete notes; the Focus settings |

- Only SHA-256 hashes are stored.
- The key is typed only on `/signin`. The API never accepts it as a token. The session lasts 30 days and is renewed when used, so a phone in use stays signed in. **Sign out** ends that sign-in on the server as well as clearing the cookie, so a copied cookie stops working; **Sign out everywhere** ends all of them.
- At most 10 tokens per account. The account page lists each token's name, app version and last use, and revokes it.
- A token cannot reach the account page, backups, export or the admin dashboard, so a lost computer is cut off by revoking its token alone.

### 4.3 States

| State | How | Tokens | Web | Data |
|---|---|---|---|---|
| `invited` | by an admin | none yet | the invite link only | kept |
| `active` | invitation accepted | work | everything | kept |
| `suspended` | by an admin | refused | only export and delete account | kept |
| `deleting` | by the user or an admin | refused | signing in offers to cancel (not after an admin's delete) | removed after **7 days**; after an admin's delete, at the next daily run |

A refused token answers `401`, so the app stops asking and keeps any unsent text.

Cancelling a delete returns the account to what it was: one that was suspended stays suspended, and only an admin's **Reactivate** lifts that. So the suspension and who asked for the delete are stored apart from the state (section 5).

Removal takes the account's notes, backups and tokens. Two copies outlive it: D1's restore history (7 days on the free plan, 30 on Workers Paid) and the owner's weekly copy outside Cloudflare, of which the last 2 are kept (section 12). Counting the 7 days, the wait for the nightly run and the 2 weeks of copies, **every copy is gone within 4 weeks** of the request (22 days at most). On Workers Paid the restore history is the longer one, and the figure is 6 weeks. The privacy page states the figure for the plan in use, and is changed before an upgrade. The page where a user deletes their account says the date of removal, and the privacy page says the figure.

### 4.4 Limits per account

| Limit | Default | Admin setting | When reached |
|---|---|---|---|
| Notes not deleted, Focus and Reminders included, but not the two fixed ones below | **7** | `max_notes` | `409 {"error": "note limit reached"}` |
| One note | **20 000** characters | `max_note_chars` | `413 {"error": "note too long"}` |
| Backups of one note | **20** | `max_backups` | the oldest are removed (section 7.4) |
| Deleted notes | kept **7 days**, never removed early to make room | `deleted_days` | removed for good after that |
| Notes in all, deleted ones included | 3 × `max_notes` | no | `409 {"error": "too many deleted notes"}` |
| Saves, colour changes, deletes and Focus setting changes | **1 000** a day (UTC) | `max_writes_day` | `429 {"error": "daily limit reached"}` with `Retry-After: 3600` |
| Text of all notes, deleted ones included | 2 MB | `note_storage_mb` | `413 {"error": "account storage full"}` for a save that would grow it |
| Backups of one account | 5 MB | `backup_storage_mb` | the oldest are removed |
| Tokens | 10 | no | the account page says so |
| Requests | 120 a minute, counted loosely ([design, section 9.1](02-design.md#91-measured-in-step-s0)) | no | `429` with `Retry-After` |

Deleted notes are not removed early because a stolen token, or a faulty client, could make and delete throwaway notes until the real ones were gone, backups included. So at the limit, a new note waits until the oldest deleted one is removed.

The daily limit keeps one account from using up the day's database writes for everyone. It does not protect the daily request quota, as a refused request still counts (section 11).

These are the limits of the free plan, and every account has them. No paid plan is defined yet. The defaults are comfortable for notes and low on purpose: raising a limit later is easy, lowering one is not.

## 5. Data model

The schema is in the [design, section 5](02-design.md#5-data-model). These rules are part of the behaviour:

- Every accepted account has a note `main` that cannot be deleted and is always of kind `note`. The app relies on this.
- **One Focus and one Reminders.** The note `focus` is always of kind `focus`, and `reminders` of kind `reminder`, whatever a save says. The apps open them by these ids. They do not count towards `max_notes` or the limit on deleted notes, so an account at the limit can still make them. They can be deleted by a client, and the next save brings them back; the web page offers no **Delete…** for them. Older Focus and Reminder notes under other ids stay as they are.
- Times are UTC text, `YYYY-MM-DD HH:MM:SS`. The app reads this form.
- A backup is never changed, only removed: by pruning, or with its note or account.
- Note text and titles are encrypted before they are stored ([design, section 8.5](02-design.md#85-encryption-of-note-text)). Re-encrypting with a new key is the one thing that rewrites a backup, and its text stays the same.

## 6. API

### 6.1 Rules for every call

- Credential: `Authorization: Bearer <token>`, or the web session cookie. It decides the account; no request names one.
- Missing, wrong, revoked, or an account that is not active: `401 {"error": "unauthorized"}`. The API never redirects.
- Replies are JSON with `Cache-Control: no-store`. Errors are `{"error": "..."}`.
- `PUT` and `PATCH` need `Content-Type: application/json`, otherwise `415`. `DELETE` sends no body and needs no content type. With a session cookie, all three also need the server's own `Origin`. A body over 1 MB is `413` before parsing.
- `uid` is `[a-z0-9-]{1,36}`, lowercase only (the app uses it in file names). Anything else is `422`.
- Unknown path under `/api/`: `404 {"error": "not found"}`. Unknown method on a known path: `405`.
- Every client sends `X-Client`, a random id of 1 to 36 `[a-z0-9-]` it made once, and `X-Active: 1` as section 8.2 says. A missing or malformed one is ignored, never refused.
- The web pages also send `X-Account`, the account they were drawn for. A credential of another account is `401`, so that a page left open cannot save into whoever signs in next in the same browser.
- The list and single-note reads answer with `X-Poll-Seconds`, on `200` and `304` alike.

### 6.2 Calls

The shape of every request and reply is in [`schemas/api.schema.json`](../schemas/api.schema.json), which the contract script checks the server against. The app's repository holds a copy.

| Call | Send | Success |
|---|---|---|
| `GET /api/v1/notes` | optional `If-None-Match` | `200 {account, client, focus, notes: [{uid, title, version, updated_at, device, color, kind}]}` with `ETag`, or `304` |
| `GET /api/v1/notes/{uid}` | optional `If-None-Match: "<version>"` | `200 {content, version, updated_at, device, kind}` with `ETag: "<version>"`, or `304` |
| `PUT /api/v1/notes/{uid}` | `{content, base_version, device, kind?}` | `200 {version, updated_at, conflict, backup_id}` |
| `PATCH /api/v1/notes/{uid}` | `{color}` | `200 {color}` |
| `DELETE /api/v1/notes/{uid}` | nothing | `200 {"deleted": true}` |
| `PUT /api/v1/focus` | `{minutes, chars}` | `200 {minutes, chars}` |

**The list** holds the notes that are not deleted, newest change first.

| Field | Meaning |
|---|---|
| `account` | The account's id. The app uses it to notice that a token belongs to another account |
| `client` | Settings for the app (section 8.3) |
| `focus` | The account's Focus settings, `{minutes, chars}` (section 9.5), always both |
| `title` | First non-blank line, whitespace collapsed, cut to 60 characters (`…` as the last), or `""`. Worked out when the text is saved |
| `color`, `kind` | On every entry; `color` is a string or `null` |

The `ETag` is a hash of the whole reply. Clients treat it as an opaque string. Accept a weak `W/"…"` form and a comma-separated list in `If-None-Match`.

The app sends `User-Agent: DesktopKit/<version> (<system>)`; the server notes the version and system on the token.

### 6.3 Reading

| Case | Answer |
|---|---|
| Deleted note | `410 {"error": "note deleted"}`, also when `If-None-Match` names its version |
| No such uid in this account | `404 {"error": "no such note"}` |

The exact words `no such note` matter: the app treats that `404` as "gone" and any other `404` as "try again later".

### 6.4 Saving (`PUT`)

| Field | Rule |
|---|---|
| `content` | String. `\r\n` and `\r` become `\n`. Over `max_note_chars` is `413`, unless the text is no longer than what is stored; a lone surrogate is `422` |
| `base_version` | Integer: the version the text was based on, `0` if never synced. Otherwise `422` |
| `device` | Optional. Reduced to letters, digits, space, dot, dash and underscore, at most 32 |
| `kind` | Optional `note`, `focus` or `reminder`; anything else is `422`. Counts only when this save creates the note; ignored for `main` |

| Case | Answer |
|---|---|
| Same text as stored | No change, no backup: `200` with the current version, `conflict: false` |
| Creates a note | `200 {"version": 1, …, "conflict": false, "backup_id": null}` |
| Blank text, unknown uid, `base_version` 0 | `200` with `"version": 0, "updated_at": null`; nothing stored |
| Blank text, unknown uid, `base_version` above 0 | `404 {"error": "no such note"}` |
| Would be one note over `max_notes` | `409 {"error": "note limit reached"}` |
| Would be one note over 3 × `max_notes`, deleted ones included | `409 {"error": "too many deleted notes"}` |
| Over `max_writes_day`, also for a colour change, delete or Focus setting change | `429 {"error": "daily limit reached"}`, `Retry-After: 3600` |
| Would grow the account past 2 MB | `413 {"error": "account storage full"}`. The app keeps the text |
| Changed text to a deleted note | Brings it back, even above `max_notes` |
| Stale `base_version` and a backup was made | `conflict: true`, `backup_id: N` |
| Anything else | `conflict: false`, `backup_id: null` |

A save never fails because of another device.

### 6.5 Colour (`PATCH`) and delete

`color` is 1 to 20 lowercase letters `a-z`; anything else, `null` included, is `422`. The server keeps no palette. A colour change is **not an edit**: `version`, `updated_at`, `device`, list order and backups stay. Deleted note: `410`. Unknown uid: `404`, and nothing is created.

`PUT /api/v1/focus` needs both values, each one of the choices of section 9.5, or it is `422`. A `tasks` sent by an older client is accepted and ignored: a Focus has no limit on tasks. It takes the headers and `Origin` rule of the other `PUT`s, and counts as a write.

Delete is a soft delete. Repeating it, or naming an unknown uid, also answers `200`, so a lost reply can be retried. `main`: `403`. Nothing removes a note for good on request: the daily job does, after `deleted_days` (section 12).

## 7. Saving rules

### 7.1 When the replaced text is kept

Blank text is never kept. A save that only adds text, with an up-to-date base, keeps nothing. Otherwise the replaced text becomes a backup when **any** of these is true:

| Rule | Condition | Catches |
|---|---|---|
| Clash | `base_version` is stale (the only case reporting `conflict`) | two devices saving over each other |
| Big removal | at least 100 characters removed, or at least half of the note | wipes, deleted blocks, paste-overs |
| No recent copy | something was removed or changed, and the note has no backup or the newest is over 60 minutes old | the first change after a break |
| Shrinking | the new text is shorter, and the replaced text is at least 100 characters longer than the newest backup | many small deletions that add up |

"Removed" is the stretch of the old text between the start and the end it shares with the new text.

**Count characters by code point**, not by JavaScript's `length`, for every character limit and rule. Storage limits count the bytes stored, which for encrypted text is about a third more than the text.

### 7.2 Two saves at the same moment

Saves that arrive together never lose a replaced text that the rules above keep, and never take an account over its note limits. How: [design, section 6](02-design.md#6-saving).

### 7.3 Server errors

A database error, including a used-up daily quota, must answer `5xx`, never `4xx`. The app keeps the text and retries on `5xx`, but stops retrying that text on most `4xx`. A reply that is not the server's JSON at all, such as an error page from Cloudflare's edge when a daily quota is used up, is treated like a `5xx`: keep the text and try again later. A quota has not been seen to run out on the free plan ([design 12.4](02-design.md#124-when-things-fail)), so the status of that page is not known.

### 7.4 Pruning backups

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

## 8. What clients rely on

The desktop app and the web page both do this.

| Event | Action |
|---|---|
| Every keystroke | Write the text to a local draft. No network |
| 1 s pause, or 10 s of continuous typing | Save |
| Window loses focus, hides or closes | Save at once |
| The app starts, a window becomes active, or time passes | Ask with `If-None-Match` (sections 8.1 and 8.2) |

- One save in flight at a time; nothing is sent when the text is unchanged.
- Text arriving from the server never replaces unsent typing. Line endings are compared as LF.
- The cursor stays in place when a newer text is shown.
- A late reply from the server never puts older text back on screen.
- A change made on another device is not skipped when local typing is undone.
- Network error or `5xx`: keep the draft, retry after 5, 10, 30, then every 60 s.
- `401`: stop and ask the user to sign in or check the token. `429`: wait `Retry-After`. For `daily limit reached` only saving waits: reading goes on.
- A note missing from the list is closed only after asking for it (`410`, or `404 no such note`) and only with nothing unsent.
- **Local copies and drafts belong to one account.** Nothing typed under one account is ever sent with another's credential.

### 8.1 When the app fetches

| When | What is asked for |
|---|---|
| The app starts | The list of notes, and each open note |
| A note window becomes active (a click, Alt+Tab) | That note, and the list |
| **My desk** becomes active | The list, then every open note that changed |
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

### 8.2 How often the timer runs

A change can only come from another device, and only while someone is using it. So the server, not the app, decides the interval, and says it in `X-Poll-Seconds`:

| Another device was in use in the last 10 minutes | The timer runs |
|---|---|
| yes | every **30 seconds** |
| no | every **5 minutes** |

**In use** means that a window has just become active, or a note was saved. A computer that only runs, or sits locked with a window in front, does not count.

- The app sends `X-Client`, a random id it made once, and `X-Active: 1` with the first request after one of its windows becomes active. A save, colour change, delete or Focus setting change counts by itself.
- "Another device" is any other `X-Client`: a second computer, or the web page on a phone.
- `X-Active: 1` is sent until a request carrying it has been answered with something other than `401`, `429` or `5xx`, so a failed request does not lose it. A refused write does not count as use.
- A reply with a shorter `X-Poll-Seconds` than the wait already running starts the wait again.
- The web list page, reloading itself because another device changed something, does not send `X-Active`.
- One computer used alone therefore asks every 5 minutes, and at once on a start or a click.
- The first change from a device that was quiet can take up to 5 minutes to show on another, unless you click a window there.
- The app holds any value between 15 and 3600 seconds, and uses **30** when the header is missing or wrong.

On this server:

- The two values are `poll_busy_seconds` (30) and `poll_quiet_seconds` (300), set on `/admin/settings`.
- "Another device" means another `X-Client` of the same account. Two computers that share a token still count as two.
- The server notes who is in use in `presence`, writing only if the stored time is over 2 minutes old.
- An account has at most 20 `presence` rows. A new id beyond that takes the oldest row if that row is over 10 minutes old, and is not stored otherwise, so made-up ids cannot use up the database writes.
- A request without `X-Client` is answered `30`. A write without one counts as another device.

### 8.3 Settings the server sends

An admin changes these on `/admin/settings`. They travel in the list reply, under `client`, so no extra request is made; a change reaches each app the next time it reads the list.

| Field | Default | The app |
|---|---|---|
| `max_notes` | 7 | stops offering **New note** at this many (the fixed Focus and Reminders are not counted) |
| `max_note_chars` | 20 000 | says "Too long to save" over this; it never cuts text |
| `latest_app` | none | offers the update, with a link to the app's own releases page |
| `min_app` | none | says that an update is needed; it keeps working |
| `notice` | empty | shows it as plain text (at most 200 characters) in **My desk** |

Until it has read them, the app uses these defaults. The server sends no addresses, markup or code.

## 9. Web pages

Server-rendered pages with a little script, usable at 320 px wide and on a desktop. Own stylesheet, no CDN. The pages follow the system's light or dark setting; a note keeps its own colour in both.

The note pages look and work like the desktop app. Mockups: [the list, before it became My desk](mockups/1-all-notes.png), [a note](mockups/2-note.png), [a Focus](mockups/3-focus.png), [editing a Focus, and the menu](mockups/4-edit-and-menu.png), [the colours](mockups/5-colours.png). The other pages: [homepage](mockups/6-home.png), [download](mockups/7-download.png), [invitation and sign-in](mockups/8-sign-in.png), [account](mockups/9-account.png), [guide and privacy](mockups/10-guide-privacy.png), [dark](mockups/15-dark.png).

### 9.1 Public

| Page | Shows |
|---|---|
| `/` | The homepage (below). Signed in: redirects to `/notes` |
| `/download` | The installer for the visitor's system, Windows or Mac (latest release of the app's repository), told from the browser's `User-Agent`, with a link to the other one; both when it cannot be told. With it the version from `latest_app`, what the unsigned-app warnings look like and how to get past them. While `latest_app` is empty, it says instead that the apps are not out yet, and links to the notes |
| `/guide` | How to start, using notes, using the phone, questions and fixes |
| `/privacy`, `/terms` | Plain-language pages |
| `/invite` | Accept an invitation (section 4.1) |
| `/signin`, `POST /logout` | Paste the account key; sign out (ends that sign-in on the server) |

**Homepage**, from the top:

1. One sentence on what it is, a screenshot, **Sign in** and **Download**. It says that accounts are by invitation, with the contact address.
2. Three steps: download the app, make a token on the account page, paste it into the app.
3. What it does: notes that stay on top, the same on every computer and the phone, lists and checkboxes, Focus, replaced text kept.
4. What it is not: not end-to-end encrypted; free and best effort.
5. Links only, centred (two columns on a phone): guide, GitHub (the app's source code and problem reports), privacy, terms, and the contact address when one is set. No slogan.

**Guide** topics: connect a computer with a token; a lost account key; add the web page to an iPhone home screen; lists and checkboxes; Focus; find replaced or deleted text in your download; "my note did not update" and "token refused"; download or delete your data.

### 9.2 Signed in

After signing in, the browser is on `/notes`. Until the first computer has connected, it shows a **Get started** panel with the three steps.

| Page or action | Shows / does |
|---|---|
| `GET /notes` | My desk (9.3) |
| `GET /notes/new`, `?kind=focus`, `?kind=reminder` | Redirects to a new uid, for a note, a Focus or a Reminder. Nothing is stored until something is typed |
| `GET /notes/{uid}` | One note (9.4), one Focus (9.5) or one Reminder (9.6) |
| `GET /account` | computers with **Revoke**, **Make a token**, **New account key**, Focus settings (9.5), storage used, **Download my data**, **Sign out everywhere**, **Delete account** |
| `GET /account/export` | What there is to download: the account (its location and Focus settings included) and every note, deleted ones too, without text |
| `GET /account/export/notes/{uid}` | One note with its text |
| `GET /account/export/notes/{uid}/backups?after=<id>` | That note's backups, 5 at a time |

The note pages save, colour and delete through the API (section 6), with the session cookie.

**No backups or deleted notes on the web page.** It does not list, restore or remove them. They are still kept (sections 7 and 12), and **Download my data** includes them.

**Download my data** is put together in the browser from the three export calls, to stay within the CPU limit, and saved as one JSON file. It waits when told `429`. The calls take the session cookie only, never a token, and work for a suspended account, which the API refuses.

Actions that destroy something ask for confirmation. Deleting the account asks the user to type the word "delete".

Times are shown in the viewer's own time zone: the time of day for today, otherwise the date.

### 9.3 My desk

The list of notes, laid out as **My desk** in the desktop app.

**From the top**

- A header: **My desk**, **+ Note**, and a person icon that opens `/account`. There is no menu. **+ Note** opens an empty note; it is stored once something is typed.
- The **Focus** card and the **Reminders** card, always there.
- A small **Notes** label and the note cards. Both are hidden when there are no note cards.

**The Focus and Reminders cards**

- Which note a card shows: the fixed note of its kind (section 4.4); if there is none, the older note of that kind changed last; if there is none of those either, the card is empty and opens the fixed note, which the first text typed makes. Drawing the card stores nothing.
- Each is in its note's colour (the lighter paper on the Focus). Its sign, a play or a bell on a small square, is in the same colour.
- Line 1: the sign, the name **Focus** or **Reminders**, and **Not saved** when it applies.
- Line 2, cut with an ellipsis: for the Focus, the task whose clock runs or is paused, else the first not done, else "All done"; for the Reminders, the next reminder and its time. At the far right, the number of items still open, or a grey check when there are none. An empty card has only the check.

**The next reminder**

- Of the items not ticked, the one whose time comes next. If none has a time to come: the first item without a time, else the first item not ticked.
- It is named without its bracket (`[10:00] Standup` shows "Standup" and "10:00"; "Reminder" when the line has only the bracket). When every item is ticked, line 2 is empty.
- The time is the next time it falls: the time of day for today, the day and time within the next six days, else the date. A date that has passed shows as it was, with **Missed** when it is a day old or more.
- Brackets are read in the browser, in its own time zone, by the app's rules (`schedule.ts`, copied from the app). The server never reads them. The card is drawn again each minute.
- The web does not ring, so unlike the app it does not put a reminder that has rung first. The app ticks a one-time reminder once it has rung; until it has run, the web moves a time without a date on to its next day.

**Note cards**

- One column, each card in its note's colour, on two lines. **`main` is first**, marked **Main**; the others follow, newest change first.
- A note's card shows its title and time. The two notes shown above are not repeated.
- An older Focus or Reminders note (another id than the fixed one) has a card here: the task or reminder it is at, the time it was changed, and the number open or the grey check. One with no items says **New focus** or **New reminder**; with all ticked, **All done**.
- A card with text not yet sent says **Not saved**.
- The limit is not shown while there is room. At the limit **+ Note** is gone, and one line under the cards says why: delete a note to make another. The Focus and Reminders cards are not affected.

### 9.4 A note

- The whole page is the note's paper. The header has **‹ My desk** (a back link, 44 px tall, its label shown at every width) and a palette button. **+** (a new note) is a round button floating at the bottom left, as in the desktop app, with a darker shade when the pointer is over it; the text scrolls clear of it.
- **The first line is the heading.** It is one plain-text editor, never HTML.
- The palette button opens the **7 colours** (yellow, green, pink, purple, blue, gray, charcoal), **My desk** and **Delete…**. A note with no colour, or a name the page does not know, is blue. A colour picked before the note is first stored is sent after that save.
- **Delete…** (not on `main`) asks first, and says that the note cannot be brought back here. It sends unsent text, then deletes and returns to the list.
- A status line: "Saved · just now", "Unsaved changes", "Not saved, retrying…", "Signed out", "Too long to save" over `max_note_chars`. The page never cuts text.
- While visible it follows sections 8.1 and 8.2.
- Drafts are kept in `localStorage` under `{account}:{uid}`, pushed when the page returns, when it goes online, and by the list page. A draft is removed once saved; signing out sends and then removes them.
- On `pagehide` or a hidden tab, one `fetch(…, {keepalive: true})` (only for bodies under 60 KB).
- A conflict shows a notice: the other text was replaced, and is kept for a while and included in **Download my data**.
- A note that was deleted elsewhere says so, and cannot be edited. Unsent text brings it back (section 6.4).

**Typing helpers** (the rules of `list.js`, which the app uses too)

- Lists continue on Enter (`-`, `*`, `•`, `1.`, `1)`, `[ ]`); Enter on an empty item ends the list; Tab and Shift+Tab indent list lines. Vietnamese Telex and other IME input are left alone while composing.
- A tap or click on `[ ]` ticks it, and again unticks it, without opening the phone keyboard.

### 9.5 A Focus

A Focus is a task list: one task a line, as many as you like; only the length of a task is limited. It has no pattern on its paper, and one Focus is the account's own (the note `focus`, section 4.4). It has two views.

**Showing** (the usual one)

- The header: **‹ My desk**, "2 of 4 done" with a bar of marks, one for each task, up to 8 tasks (more, and the count alone), a pencil and the palette button. **+** (a new note) floats at the bottom left as on a note, and is hidden while the tasks are edited.
- The task whose clock runs or is paused is at the top, with a large dial and the time left. The dial pauses it and goes on. The last tenth of the time is shown in red.
- The other tasks are rows: a circle that marks the task done, its text, and a play button. A done task has a filled check and its text crossed out; pressing the check asks "Run this again?".
- One clock runs at a time, over all Focus notes. At zero the task is ticked, and a sound plays if the page is open.
- Marking and unmarking change the note's text (`[x]`), so they are saved like typing.

**Editing** (the pencil; a new Focus starts in it)

- The tasks as plain text, with the length of the current line and the number of tasks: "25 / 40", "4 tasks". The check button or Esc finishes.
- Typing and pasting stop at the limits (`focus.js`). Text that is already longer, from elsewhere, may be shortened or ticked, never cut.

**Clocks are kept in the browser** that started them, under the account id, and removed on signing out. They are not sent to the server, so a task started on a phone does not show as running on a computer. A clock is worked out from its end time, so it is right after the phone was locked; a task whose time ran out is ticked when its Focus is next on screen.

**Focus settings** belong to the account, so every computer and phone has the same. They are changed on the account page or in the app:

| Setting | Choices | Default |
|---|---|---|
| Task time | 10, 15, 20, 30 minutes | 20 |
| Characters in a task | 30, 40, 50 | 40 |

A change reaches other devices the next time they read the list. A new time is for clocks not yet started: a running or paused one keeps its length. A lower limit cuts no text. A length chosen before 30, 40 and 50 became the choices (20) is taken as the default, 40. The server stores these and never applies them to a note's text.

**On an iPhone:** a web app manifest and `apple-touch-icon` for **Add to Home Screen**. The page does not open without a signal (no service worker in version 1).

### 9.6 A Reminder

A Reminder is a list, one reminder on each line, that starts with its time in brackets: `[3pm] Call Sam`, `[Tue Thu 3pm] Standup`. The desktop app rings it at that time. The server and the web page only store, show and edit the text: nothing rings in a browser or on a phone, and the page says so.

- The page is the note's paper with a plain textarea and the hint "One reminder on each line, like [3pm] Call Sam or [Tue Thu 3pm] Standup. They ring in the desktop app, not here." It has no typing limits, other than `max_note_chars`.
- **+ Reminder**, at the bottom left in place of **+**, opens a form as in the desktop app: **What**, once or repeating (every day, weekdays, chosen days, monthly, yearly), date and time. It shows the line it **writes**, and **Add** puts that line at the end of the text; no API change. While something is missing, **Add** says what. A line cannot be opened in the form again: it is changed as text.
- A ticked line (`[x]`) is done. The paper is the note's own colour, with no pattern.
- A new Reminder is stored by its first save, like any note, with `kind: "reminder"`. Older clients show one as a plain note and do not change its kind.

## 10. Admin pages

Under `/admin`, for signed-in accounts whose email is in `ADMIN_EMAILS`. Everyone else gets `404`. An admin whose sign-in is more than 12 hours old is asked to sign in again. **No admin page shows the text or title of a note.** Mockups: [dashboard](mockups/11-admin-dashboard.png), [accounts](mockups/12-admin-accounts.png), [one account](mockups/13-admin-account.png), [settings and log](mockups/14-admin-settings-log.png).

| Page | For |
|---|---|
| `/admin` | Dashboard: is the service healthy, and is it growing |
| `/admin/accounts`, `/admin/accounts/{id}` | Find and manage accounts |
| `/admin/settings` | What can be changed without a release |
| `/admin/log` | What admins did, and when |
| `/admin/usage` | How much 2ndDesktop, the owner's other app, is used (10.4) |

### 10.1 Dashboard

**Health**, first on the page. Each line is fine, **warning** or **problem**, with what to do:

| Line | Warning when | Suggested action |
|---|---|---|
| Database size (of 500 MB; D1 reports it with every query) | over 350 MB | lower the storage limits, or move to Workers Paid |
| Last daily job | older than 2 days | check the Cron Trigger |
| Rows under an older note key (only while a newer `NOTE_KEY_n` is set) | any | the daily job moves 20 rows or 40 000 characters a day; keep the old keys until it reads 0 (8.5) |

**Numbers:** accounts (all, and by state), new in 7 and 30 days, active in 1, 7 and 30 days, computers connected (Windows and Mac), notes, Focus notes, Reminders, storage used. Accounts by country and region.

**Lists:** app versions in use; the 10 accounts using the most storage.

Requests, rows read and written, errors and CPU time are not shown here in version 1.0: the page links to Cloudflare's dashboard, which has them, and states the free plan's daily limits beside the link. Look there weekly at first.

### 10.2 Accounts

- **Invite:** an email address gives a one-time link (section 4.1), shown once, to copy.
- **List:** email, location, created, last seen, state, notes, storage, computers. Search by email, filter by state, sort by last seen or storage.
- **One account:** the same, plus its computers (name, system, app version, last use). Actions: **New link**, **Suspend**, **Reactivate**, **Revoke all tokens**, **Delete**. Each asks for confirmation and is logged.

### 10.3 Settings

Each shows its value, default and allowed range. **Save changes** and **Reset** act on every input, so they stand below both columns.

| Group | Setting | Default |
|---|---|---|
| Sync (section 8.2) | `poll_busy_seconds` (15 to 300) | 30 |
| | `poll_quiet_seconds` (30 to 3600) | 300 |
| App (section 8.3) | `latest_app`, `min_app` | none |
| | `notice` | empty |
| Website | Banner text on every page | empty |
| | Contact address for problems and data requests | empty |
| Free plan limits (section 4.4) | `max_notes` (1 to 20) | 7 |
| | `max_note_chars` (1 000 to 100 000) | 20 000 |
| | `max_backups` (5 to 50) | 20 |
| | `deleted_days` (1 to 30) | 7 |
| | `note_storage_mb` (1 to 20): text of all notes, per account | 2 MB |
| | `backup_storage_mb` (1 to 50): backups, per account | 5 MB |
| | `max_writes_day` (100 to 20 000): saves, colour changes, deletes and Focus setting changes, per account | 1 000 |

On the page, `latest_app` reads "Offer an update to apps older than" and `min_app` "Say an update is needed to apps older than". `latest_app` also decides what `/download` shows (section 9.1).

Under these the page estimates requests a day for the computers now connected, so the effect of a change is seen before saving it.

The free plan limits can be changed here at any time and apply to every account. There is no paid plan yet, so there are no limits per account or per plan.

Lowering a limit never cuts a note's text or deletes a note that is not deleted: a long note can be shortened but not grown, and no note can be added over the count. Fewer backups or days take effect at the next save or daily job, and remove old copies for good.

**Not settings:** the session secret, the note key and `ADMIN_EMAILS` are set with `wrangler`, never on a page. Tokens per account and requests a minute are fixed. Where defaults and changed values are kept: [design, section 4.5](02-design.md#45-settings-and-limits).

### 10.4 2ndDesktop usage

Not part of Desktop Kit: the daily counts of a [separate service](../ping/README.md), read here because this is where the owner already looks. The page only reads.

- **Filters:** period (7, 30 or 90 days, 12 months), scene, system, country.
- **Figures:** active yesterday (and today so far), daily average of 7 days against the 7 before, installations this month, daily use (the average day as a share of the month's installations).
- **Chart:** active each day by scene; installations each month over 12 months.
- **Tables:** scene, country, app version, system and mode, each with its daily average and share.
- **CSV:** the daily totals under the filters.
- **Ceiling:** the service counts at most 10 000 pings a day. On a day it reached that, the page says so above the figures: the counts of that day, and so every figure that includes it, are incomplete. The days are kept for 30 days.

Days are UTC. The counts hold no ids, so nothing on the page is about one installation.

## 11. Security and privacy

- Each account reaches only its own notes.
- The server stores two pieces of personal data: the email address, and where the account's latest request came from (country and region, never the city). No name, no photo.
- **No IP address is stored or logged.** The platform works out the location from it, and the server keeps only that, on the account (the latest one, no history). The request log holds no location. The privacy page says so, without naming the host: it can change.
- Note text and titles are encrypted in the database.
- Logs never hold a token, account key, invite code, cookie, IP address or note text.

The measures behind these are in the [design, section 8](02-design.md#8-security).

**Not protected**, and said plainly on the privacy page:

- Notes are not end-to-end encrypted. They are stored encrypted, but whoever runs the server, and Cloudflare, can still read them. Do not keep passwords in notes.
- Text you erase stays in the note's backups until pruning removes it (section 7.4), which for a note's newest 3 is as long as the note. The web page has no way to remove it sooner.
- The address is public. Anyone, including an account with a faulty client or a stolen token, can use up the free daily request quota, which stops the server until 00:00 UTC. A refused request still counts, so nothing in the Worker prevents this. A Cloudflare rate limiting rule on the domain may stop a sharp flood before it reaches the Worker (to check in step S6); on the free plan there is one rule, by IP address over 10 seconds, and it would not stop a slow, steady client.

## 12. Backups and recovery

| Layer | Covers | Kept |
|---|---|---|
| `backups` table | One user's overwritten or wiped text; the user finds it in **Download my data** and copies it back | Section 7.4 |
| D1 Time Travel (built in) | The whole database | 7 days on the free plan, 30 on Workers Paid |
| A weekly export, on the owner's laptop | The whole database, if the Cloudflare account or the database is lost | The last 2 copies ([design 12.5](02-design.md#125-a-copy-outside-cloudflare)) |

Note text in both is encrypted with the server's note key: without that key neither can be read.

If damage goes unnoticed for longer than the last copy reaches back, the only other copies are what people saved with **Download my data**. The terms say so.

**Removed automatically, once a day**, in bounded batches (a run that reaches its budget carries on the next night): accounts past their deletion date; notes deleted over `deleted_days` ago; backups past the age rule; accounts with no note text that have not been seen for 90 days; old `presence` rows (over a day); expired invitations.

Restoring the database: [design, section 12](02-design.md#12-operations).

## 13. Deployment on Cloudflare

See the [design, section 11](02-design.md#11-deployment).

## 14. Free plan budget

The free plan is enough for 50 accounts in ordinary use, by estimate. It is not if many of them use all their daily writes. Nothing limits the number of accounts: invitations are made by hand, and whoever runs the server watches Cloudflare's figures and moves to the paid plan when they come near the limits. Figures and what to do near a limit: [design, section 9](02-design.md#9-capacity-and-cost). If use outgrows it, Workers Paid starts at $5 a month ([design, section 9.2](02-design.md#92-the-paid-plan)).

## 15. Running it alone, with little money

| Practice | Why |
|---|---|
| Own a domain from the first day (about $10 a year) | The app stores the server address. Moving from a free `workers.dev` address later would break every user's setup. Google sign-in (section 19) also needs one to show the app's name |
| No passwords, email or payments | Nothing to reset, bounce or refund |
| Invite people yourself | No mail service and no sign-up abuse. A lost key is the one thing that needs you |
| Everything self-service: tokens, export, delete | No support requests for routine things |
| Settings the server sends, banner | Handle load and news without releasing the app |
| App offers the new version (`latest_app`) | Otherwise old versions have to be supported for ever |
| Support through Issues and Discussions on the app's repository | Free, public, and users answer each other |
| GitHub Actions and Releases for builds and downloads | Free for the public app repository. The private server repository has GitHub's free monthly minutes, enough for its tests |
| Leave Windows installers unsigned for now | Free signing by [SignPath Foundation](https://signpath.org/terms) needs an OSI-approved licence, which PolyForm Noncommercial is not. Mac signing has no free route (Apple charges yearly) |
| A free uptime checker on a health address (`/health`) | You hear about an outage before users tell you |
| Say what the service is: free, best effort | Put it in the terms, with how to export everything |

**Email later, if ever.** It would be needed to send invitations, warn people before removing an unused account, or announce something. Candidates: [Resend](https://resend.com/pricing) (free for 3 000 a month, 100 a day, needs your own domain) or Cloudflare Email Sending (needs Workers Paid). Keep it behind one `send_email` function.

## 16. Tests

See the [design, section 13](02-design.md#13-testing).

## 17. Version 1.0 and after

Version 1.0 is the server and its web pages; the steps to it are in the [implementation plan](03-implementation-plan.md).

**After 1.0: the app.** It is built to sections 2, 6 and 8 in its own repository (section 18.3), and then the first few users are invited. Until it has run against the server, the contract script is the only proof that the two fit, so expect small server fixes then.

**Left for after 1.0**

| Feature | What it needs |
|---|---|
| Backups and deleted notes on the web page: read, restore, remove for good | Pages for them, and a restore that forces a backup |
| Dashboard charts, with requests, errors and CPU time | A `daily_stats` table written by the daily job; Cloudflare's [GraphQL Analytics API](https://developers.cloudflare.com/analytics/graphql-api/tutorials/querying-workers-metrics/) with a read-only token |
| Deactivate account (the user switches it off, and signing in turns it back on) | A `deactivated_at` column, a button on the account page |
| Weekly export of the database to R2, kept 4 weeks | A Workflow that calls D1's export API ([example](https://developers.cloudflare.com/workflows/examples/backup-d1/)), a private bucket, a token. D1 answers no queries during an export, so run it at a quiet hour. Removed data then lasts up to 6 weeks, and the privacy policy changes |

## 18. Repositories, licence and release

### 18.1 Two repositories

| | Server | App |
|---|---|---|
| Repository | [tuangatech/desknotes-server](https://github.com/tuangatech/desknotes-server) | [tuangatech/desknotes](https://github.com/tuangatech/desknotes) |
| Visibility | public until 1.0, then private | public |
| Licence | none: all rights reserved | PolyForm Noncommercial 1.0.0 |
| Holds | the Worker, web pages, tests, this spec and the design | the Windows and Mac app, installers, the public issue tracker |

The server's code layout is in the [design, section 3.2](02-design.md#32-code-layout).

- **`list.js` and `focus.js`** belong to the server repository. The app holds unchanged copies: fix a rule in the server, then copy.
- **The API contract** (sections 2, 6 and 8) is copied into the app repository's docs, as the server's is private. A change to the API is made here first.

### 18.2 The server repository

- Until it is private, treat every push as published: no secrets, private server addresses, account ids or database ids. Making it private later does not take back copies already made.

### 18.3 The app repository

**Licence:** [PolyForm Noncommercial 1.0.0](https://spdx.org/licenses/PolyForm-Noncommercial-1.0.0.html), written for software that may be used for non-commercial purposes only. Personal use, study, charities, schools and government bodies are covered.

- It is **source available**, not "open source": the Open Source Initiative does not approve licences that forbid commercial use. The homepage and README say "source available".
- People using the hosted service may use the app for anything, at work too. The terms of the service say so **(proposed)**; the licence alone would not allow it.
- Libraries and Tabler Icons keep their own licences.
- Have a lawyer check the choice before money is involved.

**No contributed code for now.** The README says that bug reports and ideas are welcome and pull requests are not merged. Taking code later needs contributor terms first: without them, [GitHub's terms](https://docs.github.com/en/site-policy/github-terms/github-terms-of-service) (D.6) put a contribution under the repository's non-commercial licence, and the author could not sell what contains it.

### 18.4 Checklists

Server 1.0:

- [ ] Privacy policy and terms published; a contact address for problems, abuse and data requests.
- [ ] README: self-contained set-up and deploy, restore, security limits.
- [ ] The repository is private.

App, before its first release:

- [ ] The `LICENSE` file, and the credit for Tabler Icons.
- [ ] No private server address, account id or database id, and no temporary files.
- [ ] README: what it is, screenshots, install, the installers' warnings (not signed), and that the Mac build is as tested as it really is.
- [ ] Private vulnerability reporting turned on in the repository's settings.

## 19. Version 2.0: Google sign-in

Not built in version 1. It is for when there are many more users and inviting by hand is too much work. It adds self sign-up and a button that connects the app without copying a token.

### 19.1 Signing in with Google

- Server-side authorization code flow with `state`, `nonce` and PKCE. Scopes: `openid email` only.
- The ID token comes straight from Google's token endpoint over HTTPS; check `iss`, `aud`, `exp`, `nonce` and `email_verified`.
- An account is identified by Google's `sub`, not by the email address, which can change.
- With self sign-up, a first sign-in creates the account if registration is open. Version 1 has no limit on the number of accounts, so decide then whether self sign-up needs one.

### 19.2 Accounts made before

The user signs in with Google, then pastes their account key once; the two are linked. Any Google account works, whatever address was invited, so version 1 asks for no Gmail address. Do not link by matching email addresses: for addresses outside Gmail and Google Workspace, [Google does not vouch for who holds them now](https://developers.google.com/identity/gsi/web/guides/verify-google-id-token). Account keys keep working.

### 19.3 Signing in from the app

The user clicks **Sign in with browser**, signs in with Google and presses **Allow**. Nothing is copied or typed. This is the usual way for a desktop app to sign in: a redirect to the computer itself, protected with PKCE ([RFC 8252](https://www.rfc-editor.org/rfc/rfc8252)).

1. The app asks `GET /api/v1/server`. A server that answers `{"browser_sign_in": true}` gets the button; otherwise the app shows only the token field.
2. The app makes a random `state` and `code_verifier`, listens on `127.0.0.1` on a free port, and opens the browser at `https://<domain>/connect?port=…&state=…&challenge=…&client=…&system=windows`. `challenge` is the SHA-256 of the verifier; `client` is its `X-Client` id.
3. Not signed in yet: the page goes through Google first and comes back. A new user gets an account here (19.1).
4. The page shows which account it is (with **Not you? Sign out**), a name for the computer that can be changed ("Windows computer"), and **Allow** and **Cancel**.
5. **Allow** makes a one-time code and sends the browser to `http://127.0.0.1:<port>/callback?code=…&state=…`. **Cancel** sends `error=cancelled` there instead.
6. The app checks `state`, shows "Connected, you can close this tab" in the browser, and sends the code and verifier to `POST /api/v1/connect/token`. The reply holds the token and the account id.
7. The token goes straight to the keychain.

- The server builds the redirect address itself from the port number. It never takes an address from the request.
- A code works once, for 5 minutes, and only with its verifier. Only the hashes are stored.
- The app listens on `127.0.0.1` only, takes one answer, and stops after 5 minutes or **Cancel**.
- The token it replaces is removed when the new one is first used, so a sign-in that fails leaves the computer connected.
- With 10 tokens already, the page says to revoke one first.

### 19.4 What it adds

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

## 20. Open questions

| # | Question | Assumed here |
|---|---|---|
| 1 | Which domain? | **Decided 2026-12-29:** the free `workers.dev` address for now. A domain is bought when there are enough users, with a new release of the app. Installed apps keep using the old address, so it must stay on until they have moved, and the app must treat the same account at the new address as the same account (2.3) |
| 2 | Are these limits right (20 000 characters a note, 20 backups, deleted notes for 7 days)? The owner set 7 notes and 1 000 writes a day, and no limit on accounts, on 2026-12-14 | Yes |
| 3 | Are the app's identifier and keychain names (2.4) right? | Yes |
| 4 | A save of 100 000 characters is over the free plan's CPU limit at times ([design, section 9.1](02-design.md#91-measured-in-step-s0)). Lower the top of the `max_note_chars` range to 50 000? | Kept at 100 000; the default is 20 000 |
| 5 | Promise deletion within 6 weeks from the start, so that moving to Workers Paid changes nothing for users? | No: 4 weeks while on the free plan |
| 6 | Add an **Erase backups and deleted notes** button to the account page? It would show neither, and give a way to remove erased text (section 11) | No |
