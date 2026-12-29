# Desktop Kit Server: Implementation plan

**Status:** phases A to C done and on staging; S5 done except the uptime check (S5.6), S6 next · **Owner:** Tuan · **Last updated:** 2026-12-27

The steps to version 1.0 and after it, in order. What the server does is in the [spec](01-server-specs.md); how it is built is in the [design](02-design.md).

Version 1.0 is the server and its web pages. The app, in [tuangatech/desknotes](https://github.com/tuangatech/desknotes), is started after it. Each step ends with something that runs, and its tests are written with it, not after. **You** marks what only the owner can do.

---

## 1. Phases

| Phase | Steps | Result | State |
|---|---|---|---|
| A. Ready to code | Set-up, S0 | An empty project that deploys, and proof the free plan can carry it | Done |
| B. Server core | S1, S2 | Notes sync through the API; invited users get tokens | Done, on staging |
| C. Web | S3, S4 | Notes in the browser and on the phone; admin pages | Done, on staging |
| D. Release | S5, S6 | Version 1.0 | In progress: S5 done except S5.6, S6 next |
| E. The app | after 1.0 | Desktop Kit, in its own repository | Not started |

## 2. Phase A: ready to code

**Set-up**

- [x] **You:** create the Cloudflare account `DeskNotes-Server`.
- [x] **You:** turn on a second factor for the login ([design 8.2](02-design.md#82-keeping-people-out-of-the-database)).
- [x] **You:** run `npx wrangler login`.
- [x] Project skeleton: `package.json`, TypeScript (strict), Wrangler, Vitest, `wrangler.jsonc`, `.gitignore`, the folders of [design 3.2](02-design.md#32-code-layout).
- [x] `/health`, one empty migration, one test.
- [x] GitHub Actions: type check and tests on each push and pull request; Dependabot on.

Done when: `npm run dev` answers `/health`, and CI is green.

**S0: try the platform.** Throw-away code on a deployed free Worker. What it found: [design 9.1](02-design.md#91-measured-in-step-s0).

- [x] Save and read a 100 000-character note, encrypted as in [design 8.5](02-design.md#85-encryption-of-note-text); measure CPU time.
- [x] What `request.cf` holds on a deployed Worker.
- [x] The app's `ETag` round trip.
- [x] The rate limit binding.
- [x] A form post under the headers of [design 8](02-design.md#8-security) (in a browser, on the local server).

Done when: CPU stays within 10 ms, or the design is changed, and nothing surprises the app's status handling (it reads `429` as a wait). The design was changed: encrypted text is stored as base64. What a client receives when a daily quota runs out is checked in step S5.

## 3. Phase B: server core

**S1: notes API**

- [x] The schema of [design 5](02-design.md#5-data-model) as the first real migration.
- [x] `src/settings.ts`: the defaults and ranges of [design 4.5](02-design.md#45-settings-and-limits).
- [x] `notes/`: the rules for keeping and pruning backups, as pure functions.
- [x] Encryption of note text ([design 8.5](02-design.md#85-encryption-of-note-text)) in `db/`.
- [x] `db/` and `api/`: the calls of [spec 6](01-server-specs.md#6-api), concurrency, limits, `ETag`, polling interval.
- [x] Middleware: size, token, rate limit, errors, the log line with location.
- [x] Test accounts made by a seed script.

Done when: the save, limit, history, concurrency, polling, encryption and isolation tests pass.

**S2: accounts**

In order. Each part ends with its tests passing.

*S2.1 Sessions and guards*

- [x] `__Host-session` cookie ([design 4.2](02-design.md#42-credentials)): account id, `session_version`, time of sign-in, expiry, HMAC with `SESSION_SECRET`. Renewing keeps the time of sign-in, which the admin pages need later ([design 8.6](02-design.md#86-what-the-owner-can-see)).
- [x] The API takes a token or the cookie ([spec 6.1](01-server-specs.md#61-rules-for-every-call)). A request with an `Authorization` header is judged by it alone.
- [x] `Origin` check on cookie writes and on every form; security headers on every reply ([design 8.3](02-design.md#83-keeping-people-out-of-the-server)).
- [x] What each account state may reach on the web ([spec 4.3](01-server-specs.md#43-states)): `suspended`: export and delete; `deleting`: cancel and sign out only, and no cancel after an admin's delete.

*S2.2 Invitations*

- [x] `npm run invite` ([spec 4.1](01-server-specs.md#41-invitation), [design 11.3](02-design.md#113-first-set-up)): a new account, or a new link for an address that has one. `--local` for the local database; otherwise `--url` gives the address to print. Its SQL is tested against the test database.
- [x] `/invite`: the code after the `#`, **Accept** in one batch ([design 4.3](02-design.md#43-accepting-an-invitation)), the account key shown once, signed in. Limited by IP address.

*S2.3 Sign in and out*

- [x] `/signin` and `POST /logout`, limited by IP address. After signing in, `/account`, until `/notes` exists (S3).

*S2.4 Account page*

- [x] Computers: name, system, app version, last use, **Revoke**. **Make a token**: a name, at most 10, the token shown once.
- [x] **New account key** (signs out other browsers), **Sign out everywhere**, storage used.
- [x] When the key was last replaced by a link ([design 8.6](02-design.md#86-what-the-owner-can-see)): a new column, in migration 0002.
- [x] **Delete account** (type "delete") and cancel. It sets the state and the date; the daily job removes the data (S5).

*S2.5 Export*

- [x] The three calls of [spec 9.2](01-server-specs.md#92-signed-in): cookie only, suspended accounts included, never a hash.
- [x] **Download my data**: the page's script puts one JSON file together and waits on `429`.

*S2.6 Finish*

- [x] `scripts/contract.mjs`: the desktop app's calls against a server ([design 13](02-design.md#13-testing)), with a throw-away account.
- [x] Every new route has its case in the two-account test.
- [x] By hand in a browser: accept, sign in, tokens, new key, export, delete and cancel; whether the cookie is kept on `http://127.0.0.1` ([design 10.4](02-design.md#104-what-local-development-does-not-show)).
- [x] README, design and this plan match what was built.

Only `SESSION_SECRET` is new. `ADMIN_EMAILS` comes with the admin pages (S4), which first use it. Not in S2: the homepage, note pages and the look of the site (S3), admin actions (S4). What was chosen where the spec is silent: [design 4.6](02-design.md#46-account-pages-and-export).

Done when: the account, security and export tests pass, and so does the contract script.

By hand: in Chromium on the local server. The download was caught in the page and checked there, not saved to disk. Not tried: `npm run invite` without `--local`, the contract script with `--token`, anything on a deployed Worker (the cookie over HTTPS, the real rate limit), an iPhone and other browsers.

## 4. Phase C: web

**Decided before starting** (mockups: [notes](mockups/1-all-notes.png), [homepage](mockups/6-home.png), [download](mockups/7-download.png), [sign-in](mockups/8-sign-in.png), [account](mockups/9-account.png), [guide and privacy](mockups/10-guide-privacy.png), [dashboard](mockups/11-admin-dashboard.png), [accounts](mockups/12-admin-accounts.png), [one account](mockups/13-admin-account.png), [settings and log](mockups/14-admin-settings-log.png), [dark](mockups/15-dark.png))

- The note pages look and work like the desktop app ([spec 9.3 to 9.5](01-server-specs.md#93-all-notes)).
- No pages for backups or deleted notes. They are kept, and **Download my data** includes them.
- Focus clocks stay in the browser that started them. Task time, tasks and characters belong to the account, changed on the account page or in the app.
- No limit on the number of accounts: invitations are by hand, and Cloudflare's figures say when to pay.
- A note is typed in CodeMirror, so the server project gets a build step ([design 4.7](02-design.md#47-note-pages)).

**Chosen when planning the build**

| Topic | Choice |
|---|---|
| Another account in the same browser | Sign out and in again in one tab, and an open note page of the first account must not save with the new cookie. The pages send `X-Account` with their account id, and the server answers `401` when the credential is another account's ([spec 6.1](01-server-specs.md#61-rules-for-every-call)) |
| New uid | Made by `GET /notes/new`, carried to the page in the address with its kind; nothing is stored until something is typed |
| The list page changing | It reloads itself when the list differs from what it was drawn with, without `X-Active` |
| Banner and contact | Read with the settings by the page frame. A failure shows the page without them |
| Admin's 12 hours | An admin with an older sign-in is asked to sign out and in again |
| Estimate of requests | One pure function, used by the settings page's server code and its script |
| Testing by hand | A local server with its own state folder and test values, so that neither `.dev.vars` nor the local database is touched |

**S3: web pages**

In order. Each part ends with its tests passing and a look in a browser, at desktop width and at 320 px.

*S3.1 Build and page frame*

- [x] `client/` bundled by esbuild into `public/`, run by `npm run build`, by `wrangler.jsonc` before `dev` and `deploy`, and in CI.
- [x] The page frame and stylesheet: the 7 colours, note and Focus papers, the dots; light and dark around the notes.
- [x] `list.js` and `focus.js` in `public/`, with their tests.
- [x] A nonce for the editor's styles. Try it first in a browser: it decides whether the editor works under the security policy.

*S3.2 All notes*

- [x] `GET /notes`: `main` first, cards, Focus task and progress, the count, the **Get started** panel.
- [x] **+ New** for a note or a Focus; `GET /notes/new`. Signing in lands on `/notes`.
- [x] The list asks again as [spec 8](01-server-specs.md#8-what-clients-rely-on) says, and sends drafts left from earlier visits.

*S3.3 A note*

- [x] `GET /notes/{uid}`: the editor, first line as heading, list helpers, ticking by click and tap.
- [x] Saving, drafts, status line, conflict and deleted notices, cursor kept when newer text arrives.
- [x] Palette: colours, **All notes**, **Delete…**.

*S3.4 A Focus*

- [x] Showing view: dial, pause, rows, done, "Run this again?", sound at zero.
- [x] Clocks: start, pause, one at a time, right after a locked phone, removed on signing out. The clock rules are pure functions with tests.
- [x] Editing view with the limits.
- [x] Focus settings kept with the account ([spec 9.5](01-server-specs.md#95-a-focus)): migration 0003, `focus` in the list reply, `PUT /api/v1/focus`, the form on the account page, the export. With tests, a case in the two-account test and in `scripts/contract.mjs`.

*S3.5 The other pages*

- [x] `/`, `/download` (its "not out yet" state while `latest_app` is empty), `/guide`.
- [x] `/privacy` and `/terms` as drafts for **You** to approve (S6); the invitation page links to them.
- [x] Web app manifest and icons.

*S3.6 On staging*

- [x] **You:** approve creating `desknotes-staging` and its secrets on Cloudflare.
- [x] Deploy to staging, and run the contract script against it.
- [x] Read the CPU time of a save, the list page and a note page: step S0 measured throw-away code. Figures in [design 9.1](02-design.md#91-measured-in-step-s0).
- [x] **You:** check by hand on a desktop browser and an iPhone: Telex in a note and a Focus, ticking by tap, a clock across a locked screen, offline and back.

Not in S3: pages for backups and deleted notes, sharing clocks between devices, admin pages (S4), a service worker.

Done when: the by-hand cases of [design 13](02-design.md#13-testing) pass, and the pages match the mockups.

**Where S3 stands:** built, tested, deployed to staging and measured. The check by hand passed on 2026-12-14, sound at zero included. The pages were then brought in line with the mockups, except the **Menu** button of the phone mockups, and are on staging. Of [design 13](02-design.md#13-testing), accepting an invitation on an iPhone is not confirmed.

**S4: admin pages**

In order, after S3.

*S4.1 Who gets in*

- [x] The `ADMIN_EMAILS` secret. Everyone else gets `404` on `/admin`.
- [x] A sign-in less than 12 hours old, from the time kept in the session cookie ([design 8.6](02-design.md#86-what-the-owner-can-see), proposed).

*S4.2 Accounts*

- [x] **Invite**, with the link shown once; the list with search, filter and sort ([spec 10.2](01-server-specs.md#102-accounts)).
- [x] One account: **New link**, **Suspend**, **Reactivate**, **Revoke all tokens**, **Delete**, each confirmed and logged. **Suspend** sets `suspended_at`, an admin's **Delete** sets `deleted_by`, and **New link** goes through the same `invites` table.
- [x] `/admin/log`.

*S4.3 Settings*

- [x] Each setting with its value, default and range, and the estimate of requests a day ([spec 10.3](01-server-specs.md#103-settings)).
- [x] The banner and contact address on the web pages; `notice`, `latest_app` and `min_app` in the list reply.

*S4.4 Dashboard*

- [x] Health lines, numbers, accounts by country and region, app versions, the largest accounts, the link to Cloudflare with the free limits ([spec 10.1](01-server-specs.md#101-dashboard)).

Done when: an admin can invite and suspend an account, a changed interval is in the next reply's `X-Poll-Seconds`, and no admin page shows note text or a title.

**Where S4 stands:** built, tested on a local server, on staging, and its pages checked by hand on 2026-12-14. The daily job has since been built (S5.1), and the dashboard shows its last run.

## 5. Phase D: release

**S5: operations**

In order. S5.1 to S5.3 come before anyone but the owner uses the server: without the daily job the note limit and the deletion promise do not hold, and until there is a copy outside Cloudflare every copy of the data is in one account. Version 1.0 stays on the free plan ([section 7](#7-decisions-after-the-review-of-2026-12-15)).

*S5.1 The daily job* ([design 12.1](02-design.md#121-daily-job); what it removes: [spec 12](01-server-specs.md#12-backups-and-recovery))

Why it is part of how the service works, not only clean-up: the note limit counts deleted notes too (up to 3 × `max_notes`, [design 6.1](02-design.md#61-concurrency)), so without the job a user who has made and deleted 21 notes can never make another (`409`); and accounts in `deleting` are never removed, which breaks the promise on the privacy page.

- [x] **Deletion timing.** `DELETE_DAYS` becomes 7 (`src/db/accounts.ts`). An admin's **Delete** sets `delete_after` to now, so the next run removes the account (`src/db/admin.ts`, and the text beside the button in `src/admin/accounts.ts`). Tests follow: `tests/accounts.test.ts`, `tests/helpers.ts`.
- [x] **What a user is told.** The delete screen says the date of removal and that they can cancel until then, and nothing more (`src/web/account.ts`). The privacy page says "within 4 weeks" (`src/web/site.ts`), the guide the 7 days.
- [x] `scheduled` handler in `src/index.ts`, calling `src/jobs/daily.ts`; its SQL is in `src/db/jobs.ts`. `triggers.crons` is `0 3 * * *` in `wrangler.jsonc` **and in `env.staging`**: an environment does not inherit triggers. **Your `wrangler.local.jsonc` needs the same two `triggers` lines** (it is not in git), or a deploy with `-c` removes the schedule.
- [x] The steps, in this order. Each one removes in bounded batches (at most 500 rows a statement, repeated) until nothing is left or the run's budget is used. One round is one D1 batch with every step once; the run repeats rounds until one removes nothing:
  1. Expired invitations.
  2. `presence` rows older than a day.
  3. Notes deleted more than `deleted_days` ago. Their backups go with them: chunks first when there are many, so no single statement is large.
  4. Backups older than 90 days, keeping the newest 3 of each note.
  5. Accounts with no note text that have not been seen for 90 days.
  6. Accounts past `delete_after`: their backups in chunks, then notes, tokens, invitations, presence, and last the account row.
  7. Sign-out records past their expiry (S5.7).
- [x] **The budget.** A free-plan invocation may make a limited number of D1 calls (50 subrequests, to check) and 10 ms of CPU, and the job is all SQL. The run stops cleanly after `MAX_ROUNDS` rounds, leaving the rest for the next night. **Measured on staging on 2026-12-15** with a backlog of 1 500 backups and a deleted note: 3 rounds, 7 ms CPU, 139 ms wall time, outcome ok. As each round adds CPU time against a limit of 10 ms, the cap is **6** (3 000 rows a statement a night). Revisit it if a night ever stops early on a real backlog.
- [x] **`daily_job_at` is written last, and only when every step ran to its end.** A run that stopped at its budget leaves it alone, so the dashboard's "older than 2 days" warning stays true. The next night carries on.
- [x] One log line with counts only: no id, address or text.
- [x] Safe to run twice, and two runs at once (every statement removes only what is due).
- [x] Tests (`tests/job.test.ts`, 16 cases), each rule and its opposite: a note deleted 6 days ago stays and one deleted 8 days ago goes; the newest 3 backups of a note stay however old; a removed account leaves no row in any table; a backlog larger than one run is finished by several runs, and only the last writes `daily_job_at`; a user stopped by the limit of 3 × `max_notes` can make a note after the job has run.
- [x] By hand: locally on 2026-12-15 (`curl.exe "http://127.0.0.1:8099/cdn-cgi/handler/scheduled"` removed a due note and its backup and wrote the time), and on staging with a temporary cron, then back to 03:00. A change of cron takes up to 15 minutes to reach Cloudflare's scheduler: a time a few minutes ahead is missed, so use `*/5 * * * *` for the test and watch the data.

*S5.2 Re-encrypting with a new key* ([design 8.5](02-design.md#85-encryption-of-note-text))

- [x] `NOTE_KEY_2` is read when set; saves use the highest number. A step of the daily job, only while a row is not under the highest key: rows are picked by the key byte at the start of the stored text, decrypted and encrypted again, and written back only if the row has not changed (no new version, no new `updated_at`). Notes and backups. Built in `src/jobs/reencrypt.ts`, called at the end of `runDaily` ([design 12.1](02-design.md#121-daily-job)); 20 rows a run (`REENCRYPT_ROWS`).
- [x] **Open, answered:** how many rows fit in one run's CPU. Measured on staging. A run moves about 20 small rows or 40 000 characters, so a rotation runs from a temporary extra cron (every 5 minutes) until none are left; no admin button was needed.
- [x] Tests (`tests/rotation.test.ts`, 11 cases): the prefix of every key number, two keys side by side, one run, a row changed while it runs is left for the next, a row that cannot be read fails the run after the others are written, nothing happens with one key.
- [x] Tried the whole rotation on staging on 2026-12-15: `NOTE_KEY_2` added, a temporary `*/5` schedule, 3 runs (20, 20 and 1 rows; left 21, 1, 0; CPU 17, 8 and 4 ms), the schedule put back, `NOTE_KEY_1` deleted, then all 6 notes read back and a save worked with key 2 alone. The 17 ms led to `REENCRYPT_CHARS`, and the deploy after the key was deleted failed until `NOTE_KEY_1` was dropped from `secrets.required` in `wrangler.jsonc` (and your `wrangler.local.jsonc`). The steps are in [design 8.5](02-design.md#85-encryption-of-note-text).

*S5.3 A copy outside Cloudflare* ([design 12.5](02-design.md#125-a-copy-outside-cloudflare))

- [x] `npm run export-backup` (`-- --env staging` for staging): `wrangler d1 export` of the deployed database, written to `weekly-backup/`, named by date. Keeps the last 2 of that database and removes the others, only after the new copy is in place; refuses a folder in the project that git does not ignore. Tried on staging: 328 KB, 2 kept and 1 removed with older files made by hand. Run by hand weekly or by the Task Scheduler at a quiet hour: D1 answers no queries while it exports.
- [x] **You:** the folder is `weekly-backup/` in the project, listed in `.gitignore`, on the owner's laptop with disk encryption (decided 2026-12-15).
- [x] `npm run check-export` (`scripts/check-export.mjs`): loads an export into a database in memory, takes the note key from the environment, and decrypts one note and one backup. This proves that the key in the password manager opens what was exported. Nothing it reads or prints goes into a file. Tried on a staging copy: it loads, a wrong key fails every row, and a copy made with a known test key reads 19 notes and 11 backups. `tests/export-check.test.ts` proves its decryption agrees with the server's. **Open for the real key:** run it once on a copy of production, with the note key from the password manager.
- [x] The privacy page and [spec 4.3](01-server-specs.md#43-states) change with this: a removed account can remain in a copy for up to 2 weeks after the removal. Counting the 7 days of grace, the nightly run and those 2 weeks, **every copy is gone within 4 weeks** (22 days at most; 6 weeks on Workers Paid). Change them before the first copy is taken of real data.

*S5.4 Restore drill* ([design 12.2](02-design.md#122-restore))

- [x] On staging: note the bookmark, change data on purpose (a deleted note, a changed text), restore to the bookmark, and check what came back. Done 2026-12-15: every count returned to its value before; the Worker kept serving.
- [x] Take a copy by S5.3 and restore it into a local database: done, the counts match staging. **You, when you like:** run `npm run check-export -- --env staging` with the staging `NOTE_KEY_1` from the password manager, to read the notes of a real copy (the check itself was proved with a known test key in S5.3).
- [x] Correct design 12 with what happened (12.2).

*S5.5 A used-up quota*

- [x] **Tried on 2026-12-15, 22:55 to 23:10 UTC: the daily quotas did not run out.** The account is on the free plan (the owner, from the dashboard). 460 000 rows were written to a throw-away table and 182 000 requests sent to `/health`. Cloudflare's own figures for the last 24 hours (the owner's screenshots of the account and Worker metrics): **183 990 requests and 183 280 invocations** (1.8 times the limit), 3 090 of the replies `503` (see below), no `429` and no Error 1027; `wrangler d1 insights`: **542 192 rows written** (5.4 times the limit) and 1.9 million read. Every reply was `200` for writes and reads alike, and saves still worked after midnight was near. Cloudflare's pages say D1 queries fail over the limits [from 2026-09-01](https://developers.cloudflare.com/changelog/post/2026-09-01-d1-free-tier-limit-enforcement/) and that the Workers limit gives Error 1027, without saying when the count is applied. So on this account the usage is counted and not enforced, at least within the hour. The Worker is the only one on the account, and its CPU time P99 was 4.2 ms. (Of the reads, 1.1 million were one test note with 1 500 backups: pruning keeps a real note to 20.) The throw-away table was dropped.
- [x] **One reply was seen, and it is ours:** 60 parallel requests made the Worker answer its own `503 {"error":"server error"}` for 44% of them (the database overloaded, not a quota), and 16 parallel ran 170 000 requests with none. A `5xx` is what spec 7.3 asks for. The replies to a used-up quota stay **untested**; what the app must do about them is in [design 12.4](02-design.md#124-when-things-fail).
- [x] Written into [design 12.4](02-design.md#124-when-things-fail): a used-up D1 limit reaches the app as our `503`, a used-up request quota as Cloudflare's page (status not seen), so **the app treats a reply that is not the server's JSON as "try again"**, as it does a `429` or `5xx`. This goes into the app's tests in phase E.

*S5.6 Uptime check*

- [ ] A free external checker on `/health` every 5 minutes, with an alert to the owner's email.

*S5.7 Small fixes from the review*

- [x] **The log line without location.** `src/http/log.ts` stops writing country and region: with the account id on every request, 7 days of lines were a location history, against [design 4.4](02-design.md#44-where-users-are). The privacy page loses "also in the server's log". Tests: the line holds no location.
- [x] **Signing out ends the session on the server** ([design 4.2](02-design.md#42-credentials)). Migration 0004 `revoked_sessions (account_id, signed_in_at, expires_at)`; `POST /logout` adds a row; the query that reads the account on every request also tests for it. Tests: a copied cookie fails after sign-out, a later sign-in works, **Sign out everywhere** still works. Built: the row's `expires_at` is 30 days after the sign-out, and the job removes it (step 7). **Before the next deploy to staging: apply migration 0004 there first** (`wrangler d1 migrations apply DB --remote --env staging`), or every signed-in request fails.
- [x] **The session key is imported once** per Worker instance and kept, as the note keys are (`src/auth/session.ts`).
- [x] The design and plan match what was built (this change of 2026-12-15).

Done when: staging has been restored, the replies to a used-up quota are written into design 12.4, the daily job has run on staging and the dashboard shows it, a copy exported from staging decrypts with its key, and the key rotation has been tried once.

**S6: version 1.0**

- [x] **You:** read and approve the privacy and terms pages; give the contact address. Link both from the invitation page. The privacy page then says: the deletion figure of S5.3 (4 weeks), no host named, no city, nothing about the law. Approved 2026-12-25; the address is set on `/admin/settings` of each deployment, not kept in the repository.
- [ ] **You:** buy the domain ([design 11.2](02-design.md#112-cloudflare-account-and-domain)). Put off on 2026-12-29 until there are enough users: the app starts on the `workers.dev` address ([spec 20](01-server-specs.md#20-open-questions)).
- [ ] Domain attached; production set up as in [design 11.3](02-design.md#113-first-set-up); check that the rate limiting rule stops requests before the Worker.
- [ ] `Strict-Transport-Security` gets `includeSubDomains`, as the domain is new and used for nothing else ([design 8.3](02-design.md#83-keeping-people-out-of-the-server)). Not `preload`.
- [ ] **Cloudflare Access in front of `/admin`** ([design 8.6](02-design.md#86-what-the-owner-can-see)): free up to 50 users, a second factor with no code. The `ADMIN_EMAILS` check stays as a second layer, and the Worker also checks the Access token header so that a policy left off fails closed. The Worker's check is built (`src/admin/access.ts`, `tests/access.test.ts`). The free plan asks for payment details and charges nothing. Working on staging since 2026-12-26. **Left:** the application, secrets and check on the production domain.
- [ ] The security checks of [design 8.8](02-design.md#88-checked-before-version-10). **Done ahead (2026-12-15):** every route in the two-account test, sign-out, no ids or secrets in the git history (`npm run check-history`), no note text in an export, the privacy phrases, and `tests/config.test.ts` for the deploy configuration. **Left:** your second factors and backup codes, the note key in the password manager and a `check-export` on production, `workers_dev` off with the domain, and Access with a refused request without its header.
- [x] README: self-contained set-up, deploy, restore and security limits (written 2026-12-15; read it once before the tag, and bring it up to date with the domain and Access). A line in the set-up: if `wrangler dev` cannot find `workerd`, run `npm rebuild workerd` (it ran fine from a clean `npm ci` on 2026-12-15, so this is only for a machine that blocks install scripts).
- [ ] **You:** make the server repository private.

Done when: the server checklist of [spec 18.4](01-server-specs.md#184-checklists) is complete.

## 6. Phase E: the app

After 1.0, in [tuangatech/desknotes](https://github.com/tuangatech/desknotes) (public, [spec 18.3](01-server-specs.md#183-the-app-repository)): built to spec sections [2](01-server-specs.md#2-the-app), [6](01-server-specs.md#6-api) and [8](01-server-specs.md#8-what-clients-rely-on), and checked against the app checklist of [spec 18.4](01-server-specs.md#184-checklists). Then invite the first few users.

Before starting, the contract between server and app becomes machine-readable (done 2026-12-29, `schemas/api.schema.json`): JSON Schemas for every request and reply, kept in this repository and copied to the app's, with `scripts/contract.mjs` checking the server's replies against them and the app's tests checking their fixtures against the same files. The app does its HTTP in Rust, so schemas serve it where TypeScript types would not. The server repository is private from 1.0, so the copy is the app's only source.

## 7. Decisions after the review of 2026-12-15

A review of the design and code made 13 points. Where each went:

| Point | Decision |
|---|---|
| Workers Paid at launch | **No.** Free plan until there are more than 30 daily users (owner, 2026-12-29). The switch is made in the dashboard and needs no code, so waiting loses nothing. Move when the figures of [design 9](02-design.md#9-capacity-and-cost) say so, and plan the privacy page change first ([design 9.2](02-design.md#92-the-paid-plan)). The risk that anyone can use up the daily quota stays accepted ([spec 11](01-server-specs.md#11-security-and-privacy)) |
| The daily job | Yes: S5.1, before any other user |
| A copy outside Cloudflare | Yes, on the owner's laptop, the last 2 copies: S5.3 |
| How long a deleted account stays | The user's delete waits 7 days, so they can change their mind; an admin's delete is removed at the next run, as nobody can cancel it. The delete screen says only the date. With 2 copies kept, every copy is gone within 4 weeks, and the privacy page says so |
| Access in front of `/admin` | Yes, at S6 |
| Location in the log | Yes: S5.7 |
| Signing out on the server | Yes, as a list of revoked sign-ins and not a session table: S5.7 |
| Machine-readable contract | Yes, at the start of phase E |
| One way to enforce the daily write limit | Not for `saveNote`: its count is read in the batch that reads the note, so one statement would save nothing, and it is the most important path. Later, after 1.0, for `setColor` and `deleteNote`, which would save a round trip each. The shared settings and store middleware is a tidy-up and waits too |
| Docs repeat code and have drifted | Yes: stale lines fixed, and the design now links to the schema, pruning, invitation and script files instead of copying them |
| The session key imported once | Yes: S5.7 |
| A wrong, well-formed token costs a read | Doc only ([design 4.1](02-design.md#41-pipeline)) |
| `includeSubDomains` | Yes, at S6 |
| `npm ci` and workerd | Not reproduced; a README line at S6 |

Later, not for 1.0: drop the `city` column in a migration (it has been empty since 2026-12-15); the phone mockups' **Menu** button; `setColor` and `deleteNote` as one conditional statement each.
