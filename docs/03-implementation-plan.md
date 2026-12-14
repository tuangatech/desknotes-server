# DeskNotes Server: Implementation plan

**Status:** phases A and B done, nothing deployed · **Owner:** Tuan · **Last updated:** 2026-12-14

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

- [x] `npm run invite` ([spec 4.1](01-server-specs.md#41-invitation), [design 11.3](02-design.md#113-first-set-up)): a new account, or a new link for an address that has one, within `max_accounts`. `--local` for the local database; otherwise `--url` gives the address to print. Its SQL is tested against the test database.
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

**S3: web pages**

- [ ] Homepage, download, guide, note list. After signing in, `/notes`.
- [ ] Note page: saving, drafts, backups, delete and restore; `list.js` and `focus.js`.
- [ ] Web app manifest and icons; light and dark.
- [ ] Deploy to staging.
- [ ] On staging, read the CPU time of a real save and note page: step S0 measured throw-away code.
- [ ] **You:** check by hand on a desktop browser and an iPhone, with Telex.

Done when: the by-hand cases of [design 13](02-design.md#13-testing) pass.

**S4: admin pages**

- [ ] Dashboard (with accounts by country and region), accounts, settings, log. Add the `ADMIN_EMAILS` secret. **Suspend** sets `suspended_at`, an admin's **Delete** sets `deleted_by`, and **New link** goes through the same `invites` table.

Done when: an admin can suspend an account, a changed interval is in the next reply's `X-Poll-Seconds`, and no admin page shows note text.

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
