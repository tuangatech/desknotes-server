# TODO: review of 2026-12-26 (read on a Mac against `336c24e`)

For the Claude session on the Windows computer, and for the owner. Fix what is listed, run `npm test` and `npm run typecheck`, and delete a finished item. **Delete this file** when it is empty.

Priority: **P0** before anyone but the owner uses the server, **P1** before version 1.0, **P2** when there is time. Items marked **Owner** need the owner's Cloudflare account or a decision, and cannot be done in code alone.

## Order of the fixes, one branch for 2 or 3 items

Each branch starts from `main`, so the pull requests do not depend on one another's commits, except where it says so. A branch leaves this file alone; delete the numbered items it fixed, and the branch's row, in the pull request that merges it (or after). Merge 1 to 3 in this order.

| # | Branch | Items | Notes |
|---|---|---|---|
| 1 | `fix/dev-note-key-and-ping-limits` | the two P0 fixes in "Done" below (dev note key; ping ceiling and IPv6 /64) | Pushed. Apply ping migration `0003` before deploying the ping Worker. |
| 2 | `fix/write-limit-and-fixed-notes` | item 5 (the daily write limit); item 4 was dropped, see it | Pushed. `src/db/notes.ts`, `src/db/save.ts`, `src/db/writes.ts`, design 6. No migration. |
| 3 | `fix/session-revocation-and-ci` | items 3 (same-second sign-in) and 7 (`npm run contract` in CI) | Migration `0006` and a new cookie format: everyone signs in once more. The CI step needs branch 1 merged first (`wrangler.dev.jsonc`). |
| 4 | `feat/admin-visibility` | items 6 (rows under an older key) and 9 (ping ceiling shown) | Both are admin pages. Needs branch 1 for the ceiling. |
| 5 | `docs/status-refresh` | Stale docs, below | After the code branches, so the status lines match what merged. |
| 6 | `release/access-and-domain` | items 1 (Access check in the Worker) and 10 (HSTS `includeSubDomains`), and `workers_dev` off | Blocked on the owner: the Access application and the domain. |
| later | with the app repository | item 8 (shared reminder-syntax cases) | Needs the desktop repository. |

## Done on branch `fix/dev-note-key-and-ping-limits` (merge it, then delete this section)

- **P0, local dev could not save a note.** `wrangler dev` reads from `.dev.vars` only the names in `secrets.required`, and `NOTE_KEY_1` had been taken out of it. `npm run dev` now uses `wrangler.dev.jsonc` (the same, with `NOTE_KEY_1` listed). `tests/config.test.ts` fails if the two files differ in anything else. Proved by hand: `npm run contract` passes all checks and the daily job answers `200`.
- **P0, the public ping endpoint could use up the account's free quota.** The ping has no login, a new id writes rows, and D1's 100 000 rows a day are shared with DeskNotes. Now: a ceiling of 10 000 pings a day (`MAX_PINGS_DAY`, new table `ping_cap`, migration `0003`; past it nothing is written), and IPv6 callers are limited by their /64 (`src/http/address.ts`, also used by DeskNotes' own limiter). **Owner:** apply `ping/migrations/0003_ping_cap.sql` to `usage-ping-staging` and `usage-ping` *before* deploying the ping Worker (`ping/README.md`, Deploy).

## P0

1. **Owner: Cloudflare Access in front of `/admin`** (plan S6, design 8.6). Needs the Cloudflare dashboard (Zero Trust, an Access application and a policy for your email) and a decision on the domain. Then the code part, which a session can do: the Worker checks the `Cf-Access-Jwt-Assertion` header (signature, audience, expiry) and refuses without it, so a policy left off fails closed; `ADMIN_EMAILS` stays as the second layer. Find out first whether the free plan asks for a payment method.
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
