# DeskNotes Server: Implementation plan

**Status:** phases A and B done; phase C built, on staging and checked by hand · **Owner:** Tuan · **Last updated:** 2026-12-14

The steps to version 1.0 and after it, in order. What the server does is in the [spec](01-server-specs.md); how it is built is in the [design](02-design.md).

Version 1.0 is the server and its web pages. The app, in [tuangatech/desknotes](https://github.com/tuangatech/desknotes), is started after it. Each step ends with something that runs, and its tests are written with it, not after. **You** marks what only the owner can do.

---

## 1. Phases

| Phase | Steps | Result | State |
|---|---|---|---|
| A. Ready to code | Set-up, S0 | An empty project that deploys, and proof the free plan can carry it | Done |
| B. Server core | S1, S2 | Notes sync through the API; invited users get tokens | Done, not deployed |
| C. Web | S3, S4 | Notes in the browser and on the phone; admin pages | Not started |
| D. Release | S5, S6 | Version 1.0 | Not started |
| E. The app | after 1.0 | DeskNotes Community, in its own repository | Not started |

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

**Where S3 stands:** built, tested, deployed to staging and measured. The check by hand passed on 2026-12-14, sound at zero included. The pages were then brought in line with the mockups, except the **Menu** button of the phone mockups; those changes are not on staging yet. Of [design 13](02-design.md#13-testing), accepting an invitation on an iPhone is not confirmed.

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

**Where S4 stands:** built, tested on a local server, on staging, and its pages checked by hand on 2026-12-14. The last daily job reads "not run yet" until step S5.

## 5. Phase D: release

**S5: operations**

- [ ] The daily job.
- [ ] The job that re-encrypts with a new key ([design 8.5](02-design.md#85-encryption-of-note-text)).
- [ ] Restore staging with Time Travel once, and correct [design 12](02-design.md#12-operations) with what happened.
- [ ] On staging, before there are users: use up the daily requests and row writes once, and see what a client receives. The app must be able to read it as "try again" ([spec 7.3](01-server-specs.md#73-server-errors)). Until 00:00 UTC this stops everything on the account.
- [ ] An uptime check on `/health`.

Done when: staging is restored, and the replies to a used-up quota are written into [design 12.4](02-design.md#124-when-things-fail).

**S6: version 1.0**

- [ ] **You:** read and approve the privacy and terms pages; give the contact address. Link both from the invitation page.
- [ ] **You:** buy the domain ([design 11.2](02-design.md#112-cloudflare-account-and-domain)).
- [ ] Domain attached; production set up as in [design 11.3](02-design.md#113-first-set-up); check that the rate limiting rule stops requests before the Worker.
- [ ] The security checks of [design 8.8](02-design.md#88-checked-before-version-10).
- [ ] README: self-contained set-up, deploy, restore and security limits.
- [ ] **You:** make the server repository private.

Done when: the server checklist of [spec 18.4](01-server-specs.md#184-checklists) is complete.

## 6. Phase E: the app

After 1.0, in [tuangatech/desknotes](https://github.com/tuangatech/desknotes) (public, [spec 18.3](01-server-specs.md#183-the-app-repository)): built to spec sections [2](01-server-specs.md#2-the-app), [6](01-server-specs.md#6-api) and [8](01-server-specs.md#8-what-clients-rely-on), and checked against the app checklist of [spec 18.4](01-server-specs.md#184-checklists). Then invite the first few users.
