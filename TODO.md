# TODO: review of 2026-12-26 (read on a Mac against `336c24e`)

For the Claude session on the Windows computer, and for the owner. Fix what is listed, run `npm test` and `npm run typecheck`, and delete a finished item. **Delete this file** when it is empty.

Priority: **P0** before anyone but the owner uses the server, **P1** before version 1.0, **P2** when there is time. Items marked **Owner** need the owner's Cloudflare account or a decision, and cannot be done in code alone.

## Order of the fixes, one branch for 2 or 3 items

Each branch starts from `main`, so the pull requests do not depend on one another's commits, except where it says so. A branch leaves this file alone; delete the numbered items it fixed, and the branch's row, in the pull request that merges it (or after). Branch 1 (dev note key, ping limits, IPv6 /64) is merged; merge 2 and 3 in this order.

| # | Branch | Items | Notes |
|---|---|---|---|
| 2 | `fix/write-limit-and-fixed-notes` | item 5 (the daily write limit); item 4 was dropped, see it | Pushed. `src/db/notes.ts`, `src/db/save.ts`, `src/db/writes.ts`, design 6. No migration. |
| 3 | `fix/session-revocation-and-ci` | items 3 (same-second sign-in) and 7 (`npm run contract` in CI) | Migration `0006` and a new cookie format: everyone signs in once more.  |
| 4 | `feat/admin-visibility` | items 6 (rows under an older key) and 9 (ping ceiling shown) | Both are admin pages. The ceiling it shows is built. |
| 5 | `docs/status-refresh` | Stale docs, below | After the code branches, so the status lines match what merged. |
| 6 | `release/access-and-domain` | items 1 (Access on production) and 10 (HSTS `includeSubDomains`), and `workers_dev` off | Blocked on the owner: the domain. |
| later | with the app repository | item 8 (shared reminder-syntax cases) | Needs the desktop repository. |

## Done

- Local dev note key; ping ceiling, version limit and IPv6 /64 (PR 6). Migration `0003` is applied and the ping Worker deployed, staging and production (2026-12-27).
- Cloudflare Access on `/admin`, with the Worker's own check of the token (PR 7). Works on staging.
- Dependency updates (PR 5). DeskNotes staging is deployed with PRs 5, 6 and 7 (2026-12-27). Run `npm ci` on other machines.

## P0

1. **Owner: Cloudflare Access on production**, when it is set up: an application for `/admin` and `/admin/*`, and the secrets `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD` (`docs/DEVELOPER.md`).
2. **Owner: go to Workers Paid at launch (about 5 dollars a month)**, or accept that a busy day returns `503` to everyone. The free limits are shared by DeskNotes and the ping: 100 000 requests and 100 000 rows written a day, 10 ms of CPU a request.

## P1

3. **Signing in again in the same second as a sign-out fails.** `revoked_sessions` (migration 0004) is keyed on `(account_id, signed_in_at)` in whole seconds, so the new session counts as revoked and answers `303 /signin`. Give each session a random id and revoke on `(account_id, session_id)`, or make a new sign-in later than any revoked one. Add a test: sign in, sign out, sign in at once, and the third request is `200`. A person cannot do this by hand; scripts and tests can.
4. ~~`DELETE /api/v1/notes/focus` and `/reminders` are allowed.~~ **Dropped: by design.** Spec 4.4 says a client may delete them and the next save brings them back; the page only hides Delete, and `client/pages/note.ts` handles it. Only reopen it if the owner wants the server to refuse (a spec change as well: `403` as for `main`).
5. **The daily write limit can be passed.** `saveNote`, `setColor` and `deleteNote` read the day's count, then write, and `countWrite` always adds one: saves that arrive together all pass. `setFocus` already does it in one conditional `UPDATE`; use the same for the others, so the limit holds.
6. **Key rotation is slow.** The daily job re-encrypts at most 20 rows or 40 000 characters a day (`src/jobs/reencrypt.ts`), so a few hundred rows (backups count) take weeks, and the old key must stay until `left: 0`. Show "rows still under an older key" on the dashboard, and raise the budget on the paid plan.
7. **Run `npm run contract` in CI** (a local server with a throw-away `.dev.vars`). The vitest tests set the note key themselves, which is how P0 item 1 above went unseen.

## P2

8. **The reminder syntax is in two places.** `client/schedule.ts` reads lines such as `[Tue Thu 3pm] Standup` for the web page, and the desktop app has to read them the same way. Publish test cases both repositories run (a JSON file of line, expected schedule), or one shared module.
9. **Ping ceiling is silent.** Past `MAX_PINGS_DAY` the counts stop and nothing says so. Show "ceiling reached" on `/admin/usage` when `ping_cap.pings` is at the ceiling for today.
10. Add `includeSubDomains` to HSTS when the domain exists (`src/http/headers.ts` and `public/_headers`, which must say the same).

## Stale docs

- `docs/03-implementation-plan.md`: the status line (line 3) still says "phase D next, starting with the daily job (S5)", and the phases table says phase D is "Next". S5 is done except S5.6 (the uptime check), and S6 is next. Set "Last updated". Line 200 ("Where S4 stands") says the last daily job reads "not run yet" until S5; the job exists and the dashboard shows its last run.
- `docs/01-server-specs.md` line 3 and `docs/02-design.md` line 3: the status lines say "built up to the admin pages" and "steps S1 to S4". Say S1 to S5 (S5.6 open), and update the dates. They should also name the reminder kind, the fixed Focus and Reminders notes and the usage ping, if not yet.
- `README.md`: the commands are for PowerShell (`curl.exe`, ```` ```powershell ````). Add one line saying that on a Mac or Linux it is `curl`. Design 10.3 already says so.
- `docs/02-design.md` 10.1 names this computer as Windows 11 with Node 24.12. The Mac that ran these checks had Node 26.4 and npm 11 and passed everything: add a line, or say the table is the Windows machine's.
- A machine behind a TLS-inspecting proxy (Zscaler on the Mac) fails `npm ci` with `UNABLE_TO_GET_ISSUER_CERT_LOCALLY`. One line in the README: set `NODE_EXTRA_CA_CERTS` to the proxy's root certificate.

## Not bugs, worth knowing

- `npm ci` prints "workerd postinstall blocked" (npm's `allow-scripts`). Tests and `wrangler dev` still work. The README has the `npm rebuild workerd` note.
- Not checked on the Mac: anything on staging or Cloudflare, `npm run export-backup` (needs a remote database), and a real browser. The client code for reminders was only skimmed.
- Anyone can still send pings with made-up ids, so the usage counts can be wrong. They are for the owner's own information only.
