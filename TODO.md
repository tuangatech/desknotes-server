# TODO: found on 2026-12-16 (checked on a Mac against `9219798`)

For the Claude session on the Windows computer. Read, fix what is listed, run `npm test` and `npm run typecheck`, then **delete this file** in the same commit.

What was checked: `npm ci`, `npm run typecheck`, `npm run build`, `npm test` (383 tests) and `npm audit` all pass, and `npm run check-history` finds nothing. The local server was also run by hand: invite, accept, sign in and out, the admin pages, the public pages, `Origin` check, the daily job and `npm run contract`. Two bugs showed up that the tests do not catch.

## Bugs

### 1. Local dev cannot save a note (important)

Commit `88e65f2` took `NOTE_KEY_1` out of `secrets.required` in `wrangler.jsonc`, so a retired key does not stop a deploy. But `wrangler dev` reads from `.dev.vars` only the names listed in `secrets.required`. Locally there is now **no note key at all**.

- Seen: `.dev.vars` with `NOTE_KEY_1`, `SESSION_SECRET` and `ADMIN_EMAILS`; `npm run dev`; any save gives `503`, the log says `no note key is set` (`src/db/crypto.ts`, `newestNumber`). `GET /cdn-cgi/handler/scheduled` gives `500` from `src/jobs/reencrypt.ts`. `npm run contract` fails 8 checks (colouring, a deleted note, one note too many and the ones after them).
- Proved: with `"NOTE_KEY_1"` put back in `secrets.required` temporarily, the daily job answered `ok` and `npm run contract` passed all checks.
- Why the tests miss it: they set the key themselves (`vitest.config.ts`, `tests/env.d.ts`).
- The README's first-run steps, and design 10.2, lead straight into this.

Fix, either:

- **(a) Recommended:** a small config used only by `npm run dev`, `seed` and `contract` (for example `wrangler.dev.jsonc`, with the same bindings and `"secrets": { "required": ["SESSION_SECRET", "NOTE_KEY_1", "ADMIN_EMAILS"] }`). Deploy configs stay as they are. Check that `build`, `assets` and the `d1_databases` name still match, so `migrate:local` and the scripts use the same local database.
- **(b)** put `NOTE_KEY_1` back in `secrets.required`. One line, but it brings back the deploy failure after the old key is deleted (design 8.5, "Found by the trial"). The rotation steps would then need "drop `NOTE_KEY_1` from `secrets.required`, deploy, then delete the secret".

Whichever is chosen, add a test or a check that would have caught it. For example a test that reads `wrangler.jsonc` and the dev config and fails if a name the code needs (`NOTE_KEY_1`, `SESSION_SECRET`, `ADMIN_EMAILS`) is missing from the dev one (`tests/config.test.ts` is the place).

### 2. Signing in again in the same second as a sign-out fails (minor)

`revoked_sessions` (migration 0004) is keyed on `(account_id, signed_in_at)` in whole seconds. Sign in, sign out, and sign in again within one second: the new session gets the same `signed_in_at`, so it counts as revoked and the first request answers `303 /signin`. Two seconds apart it works.

- A person cannot do this by hand. Scripts and tests can.
- Fix, either: give each session a random id and revoke on `(account_id, session_id)`, or make a new sign-in's time later than any revoked one (finer unit, or a counter). Add a test: sign in, sign out, sign in at once, and the third request is `200`.
- If it is left as it is, say so in `docs/02-design.md` section 4.2.

## Stale docs

- `docs/03-implementation-plan.md`: the status line (line 3) still says "phase D next, starting with the daily job (S5)", and the phases table says phase D is "Next". S5 is done except S5.6 (the uptime check), and S6 is next. Set "Last updated" to today. Line 200 ("Where S4 stands") says the last daily job reads "not run yet" until S5; the job exists and the dashboard shows its last run.
- `docs/01-server-specs.md` line 3 and `docs/02-design.md` line 3: the status lines say "built up to the admin pages" and "steps S1 to S4". Say S1 to S5 (S5.6 open), and update the dates.
- `docs/02-design.md` section 4.5: the table and the paragraph under it say `secrets.required` holds `SESSION_SECRET`, `NOTE_KEY_1` and `ADMIN_EMAILS`. It now holds `SESSION_SECRET` and `ADMIN_EMAILS` only. Rewrite after the fix of bug 1 (what is read from `.dev.vars`, and where `NOTE_KEY_1` comes from locally).
- `README.md` "Running it locally" and `docs/02-design.md` 10.2: the first-run steps say to put `NOTE_KEY_1` in `.dev.vars`. Make them true after bug 1 is fixed.
- `README.md`: the commands are for PowerShell (`curl.exe`, ```` ```powershell ````). Add one line saying that on a Mac or Linux it is `curl`. Design 10.3 already says so.
- `docs/02-design.md` 10.1 names this computer as Windows 11 with Node 24.12. The Mac that ran these checks had Node 26.4 and npm 11 and passed everything: add a line, or leave the table as the Windows machine's and say so.

## Not bugs, worth knowing

- `npm ci` printed "workerd postinstall blocked" (npm's `allow-scripts`). Tests and `wrangler dev` still worked. The README already has the `npm rebuild workerd` note.
- Not checked on the Mac: anything on staging or Cloudflare, `npm run export-backup` (needs a remote database), and a real browser. Only curl was used for the pages.
