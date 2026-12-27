# TODO: review of 2026-12-26 (read on a Mac against `336c24e`)

For the Claude session on the Windows computer, and for the owner. Fix what is listed, run `npm test` and `npm run typecheck`, and delete a finished item. **Delete this file** when it is empty.

Priority: **P0** before anyone but the owner uses the server, **P1** before version 1.0, **P2** when there is time. Items marked **Owner** need the owner's Cloudflare account or a decision, and cannot be done in code alone.

## Order of the fixes, one branch for 2 or 3 items

Each branch starts from `main`, so the pull requests do not depend on one another's commits, except where it says so. A branch leaves this file alone. Once its pull request is merged to `main`, add it under **Done** with the date and time, and delete the numbered items it fixed and its row. Branches 1 to 3 are merged.

| # | Branch | Items | Notes |
|---|---|---|---|
| 4 | `feat/admin-visibility` | items 6 (rows under an older key) and 9 (ping ceiling shown) | Both are admin pages. Item 9 also changes `ping/` (the ceiling counts are kept 30 days): deploy the ping Worker to staging, then production, after the merge. |
| 6 | `release/access-and-domain` | items 1 (Access on production) and 10 (HSTS `includeSubDomains`), and `workers_dev` off | Blocked on the owner: the domain. |
| later | with the app repository | item 8 (shared reminder-syntax cases) | Needs the desktop repository. |

## Done

Times are US Eastern.

- [x] 2026-12-26 22:45: Cloudflare Access on `/admin`, with the Worker's own check of the token (PR 7). Works on staging.
- [x] 2026-12-26 22:51: local dev note key; ping ceiling, version limit and IPv6 /64 (PR 6, branch `fix/dev-note-key-and-ping-limits`).
- [x] 2026-12-26 22:52: dependency updates (PR 5). Run `npm ci` on other machines.
- [x] 2026-12-27 10:01: ping migration `0003` applied and the ping Worker deployed to staging.
- [x] 2026-12-27 10:01: DeskNotes deployed to staging with PRs 5, 6 and 7.
- [x] 2026-12-27 10:02: ping migration `0003` applied and the ping Worker deployed to production.
- [x] 2026-12-27: stale docs brought up to date (status lines, README notes for Mac and proxies, design 10.1).
- [x] 2026-12-27 10:12: the daily write limit holds when requests arrive together (PR 8, branch `fix/write-limit-and-fixed-notes`; item 5).
- [x] 2026-12-27 10:12: each sign-in has an id of its own, and CI runs `npm run contract` (PR 9, branch `fix/session-revocation-and-ci`; items 3 and 7). Migration `0006` signs everyone out once.
- [x] 2026-12-27 10:16: migration `0006` applied and DeskNotes deployed to staging with PRs 8 and 9.
- [x] 2026-12-27 10:52: CI on Node 26, Node 24 or later required, hono and `@codemirror/view` patched (PR 10). Run `npm ci` on other machines. Not deployed yet.

## P0

1. **Owner: Cloudflare Access on production**, when it is set up: an application for `/admin` and `/admin/*`, and the secrets `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD` (`docs/DEVELOPER.md`).
2. **Owner: go to Workers Paid at launch (about 5 dollars a month)**, or accept that a busy day returns `503` to everyone. The free limits are shared by DeskNotes and the ping: 100 000 requests and 100 000 rows written a day, 10 ms of CPU a request.

## P1

4. ~~`DELETE /api/v1/notes/focus` and `/reminders` are allowed.~~ **Dropped: by design.** Spec 4.4 says a client may delete them and the next save brings them back; the page only hides Delete, and `client/pages/note.ts` handles it. Only reopen it if the owner wants the server to refuse (a spec change as well: `403` as for `main`).
6. **Key rotation is slow.** The daily job re-encrypts at most 20 rows or 40 000 characters a day (`src/jobs/reencrypt.ts`), so a few hundred rows (backups count) take weeks, and the old key must stay until `left: 0`. Show "rows still under an older key" on the dashboard.

## P2

8. **The reminder syntax is in two places.** `client/schedule.ts` reads lines such as `[Tue Thu 3pm] Standup` for the web page, and the desktop app has to read them the same way. Publish test cases both repositories run (a JSON file of line, expected schedule), or one shared module.
9. **Ping ceiling is silent.** Past `MAX_PINGS_DAY` the counts stop and nothing says so. Show "ceiling reached" on `/admin/usage` when `ping_cap.pings` is at the ceiling for today.
10. Add `includeSubDomains` to HSTS when the domain exists (`src/http/headers.ts` and `public/_headers`, which must say the same).

## Not bugs, worth knowing

- `npm ci` prints "workerd postinstall blocked" (npm's `allow-scripts`). Tests and `wrangler dev` still work. The README has the `npm rebuild workerd` note.
- Not checked on the Mac: anything on staging or Cloudflare, `npm run export-backup` (needs a remote database), and a real browser. The client code for reminders was only skimmed.
- Anyone can still send pings with made-up ids, so the usage counts can be wrong. They are for the owner's own information only.
