# DeskNotes Server: Implementation plan

**Status:** phase A done, step S1 built, nothing deployed · **Owner:** Tuan · **Last updated:** 2026-12-14

The steps to version 1.0 and after it, in order. What the server does is in the [spec](01-server-specs.md); how it is built is in the [design](02-design.md).

Version 1.0 is the server and its web pages. The app, in [tuangatech/desknotes](https://github.com/tuangatech/desknotes), is started after it. Each step ends with something that runs, and its tests are written with it, not after. **You** marks what only the owner can do.

---

## 1. Phases

| Phase | Steps | Result | State |
|---|---|---|---|
| A. Ready to code | Set-up, S0 | An empty project that deploys, and proof the free plan can carry it | Done |
| B. Server core | S1, S2 | Notes sync through the API; invited users get tokens | S1 built, S2 next |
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

- [ ] Invitations and `npm run invite`; the account key; session cookies; `Origin` check and security headers.
- [ ] Account page: computers, tokens, new key, sign out everywhere, export, delete.
- [ ] The contract script that makes the desktop app's calls.

Done when: the account, security and export tests pass, and so does the contract script.

## 4. Phase C: web

**S3: web pages**

- [ ] Homepage, download, guide, note list.
- [ ] Note page: saving, drafts, backups, delete and restore; `list.js` and `focus.js`.
- [ ] Web app manifest and icons; light and dark.
- [ ] Deploy to staging.
- [ ] On staging, read the CPU time of a real save and note page: step S0 measured throw-away code.
- [ ] **You:** check by hand on a desktop browser and an iPhone, with Telex.

Done when: the by-hand cases of [design 13](02-design.md#13-testing) pass.

**S4: admin pages**

- [ ] Dashboard (with accounts by country and region), accounts, settings, log.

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

- [ ] **You:** read and approve the privacy and terms pages; give the contact address.
- [ ] **You:** buy the domain ([design 11.2](02-design.md#112-cloudflare-account-and-domain)).
- [ ] Domain attached; production set up as in [design 11.3](02-design.md#113-first-set-up); check that the rate limiting rule stops requests before the Worker.
- [ ] The security checks of [design 8.8](02-design.md#88-checked-before-version-10).
- [ ] README: self-contained set-up, deploy, restore and security limits.
- [ ] **You:** make the server repository private.

Done when: the server checklist of [spec 18.4](01-server-specs.md#184-checklists) is complete.

## 6. Phase E: the app

After 1.0, in [tuangatech/desknotes](https://github.com/tuangatech/desknotes) (public, [spec 18.3](01-server-specs.md#183-the-app-repository)): built to spec sections [2](01-server-specs.md#2-the-app), [6](01-server-specs.md#6-api) and [8](01-server-specs.md#8-what-clients-rely-on), and checked against the app checklist of [spec 18.4](01-server-specs.md#184-checklists). Then invite the first few users.
