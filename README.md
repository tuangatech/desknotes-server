# DeskNotes Community: server

A free, invite-only note service that keeps a few small plain-text notes in step between a Windows or Mac app and a web page, including on a phone. It is built to run on Cloudflare's free plan.

**Status:** the server is built through step S5: the notes API, accounts, the website, the note and Focus pages, the admin pages, the daily clean-up, the weekly copy outside Cloudflare, the restore drill, key rotation and server-side sign-out. It runs locally and on staging. Version 1.0 (step S6) is still to come: a domain, production, Cloudflare Access in front of the admin pages, and the final privacy and terms pages. Until then the privacy and terms pages are drafts.

## What it does

- Accounts by invitation. The server holds no passwords and sends no email.
- A few plain-text notes per account, including a **Focus** (a task list with countdowns) and a **Reminders** list that the desktop app rings.
- Sync between computers and the web page. The last save wins, and replaced text is kept as a backup.
- Admin pages for invitations, account management and limits. They never show the text of a note.

The limits for free accounts are in [section 4.4 of the spec](docs/01-server-specs.md#44-limits-per-account).

## Security and its limits

Read this before you run it for other people.

- **Notes are encrypted in the database, not end-to-end.** Note text and titles are AES-256-GCM encrypted by the Worker with `NOTE_KEY_n`. Whoever controls the Cloudflare account, and so can deploy code that uses the key, can read every note. Say so to your users: the privacy page does.
- **Losing the note key loses every note and backup.** Cloudflare never shows a secret again. Put each key in a password manager before you set it.
- **Emails, locations (country and region), token hashes and times are not encrypted.** A database export is personal data.
- **One operator and one account hold everything.** A stolen Cloudflare or GitHub login, or a deleted database, loses it all. Turn on a second factor and keep offline backup codes. The weekly copy below is the defence against a lost account.
- **An admin can take over an account** with **New link**. It is not silent (the user is signed out and the admin log records it), but it is possible.
- **The free plan has daily limits** (100 000 requests, 100 000 D1 rows written): see [design section 9](docs/02-design.md#9-capacity-and-cost). On the account tried on 2026-12-15 they were counted and not enforced, but do not rely on that. When one runs out, a client gets an error and keeps its text.
- **It is not hardened against a determined attacker.** Rate limiting is loose by design. The full list of what is not protected is in [spec section 11](docs/01-server-specs.md#11-security-and-privacy).

## Stack

Cloudflare Workers with TypeScript, Hono, D1 (SQLite) and Cron Triggers. Tests with Vitest. The browser code in `client/` is bundled by esbuild into `public/app/`.

## Running it locally

Needs Node.js 24 or later. No Cloudflare account is needed. The commands are for PowerShell; on a Mac or Linux, type `curl` where they say `curl.exe`.

Make a file `.dev.vars` in the project folder. Git ignores it.

```
NOTE_KEY_1=<32 random bytes in base64url>
SESSION_SECRET=<32 random bytes in base64url>
ADMIN_EMAILS=you@example.com
```

`ADMIN_EMAILS` names who sees the admin pages at `/admin`. This prints a suitable value for the other two; use a different one for each:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
```

Then:

```powershell
npm install
npm run migrate:local
npm run invite -- --local you@example.com
npm run dev
```

`invite` prints a link. Open it, press **Accept** and save the account key. Your notes are at `/notes`; a token for a computer is made on the account page. The server is at `http://127.0.0.1:8099`; try `/health`, or:

```powershell
curl.exe -H "Authorization: Bearer <token>" http://127.0.0.1:8099/api/v1/notes
```

`npm run invite` again for the same address gives a new link, for a lost key. `npm run seed -- test@example.com` is a shortcut that makes a test account and prints its token without the browser.

The daily job can be run by hand while `npm run dev` is running:

```powershell
curl.exe "http://127.0.0.1:8099/cdn-cgi/handler/scheduled"
```

If `wrangler dev` cannot find `workerd` (a machine that blocks install scripts), run `npm rebuild workerd`.

If `npm ci` fails with `UNABLE_TO_GET_ISSUER_CERT_LOCALLY` (a proxy that inspects TLS), set `NODE_EXTRA_CA_CERTS` to the proxy's root certificate file.

## Deploying

You need a Cloudflare account, and before release a domain. Your own account and database ids stay **out of git**: they go in `wrangler.local.jsonc`, a git-ignored copy of `wrangler.jsonc` with `account_id` and the real `database_id` values, which you pass with `-c`. The design has the details ([section 11](docs/02-design.md#11-deployment)); the short form:

```powershell
npx wrangler login
npx wrangler d1 create desknotes --location=enam
npx wrangler d1 migrations apply DB --remote -c wrangler.local.jsonc
npx wrangler secret put SESSION_SECRET -c wrangler.local.jsonc
npx wrangler secret put NOTE_KEY_1 -c wrangler.local.jsonc
npx wrangler secret put ADMIN_EMAILS -c wrangler.local.jsonc
npm run build
npx wrangler deploy -c wrangler.local.jsonc
npm run invite -- --url https://<your address> you@example.com
```

- Save the note key in your password manager **before** you set it.
- `/admin` needs Cloudflare Access in front of it, or it answers `404` anywhere but on your own computer. In **Zero Trust**, add a self-hosted application for your host name with the paths `admin` and `admin/*`, and a policy that allows your email only. Then set `ACCESS_TEAM_DOMAIN` (`https://<team>.cloudflareaccess.com`) and `ACCESS_AUD` (the application's AUD tag) with `wrangler secret put`, as above. Each environment has its own application and values.
- For staging add `--env staging` to each command, with its own database (`desknotes-staging`), `SESSION_SECRET` and note key. Staging holds test data only.
- Keep the two `triggers` lines (`0 3 * * *`) in `wrangler.local.jsonc` too, at the top and in `env.staging`: an environment does not inherit them, and a deploy without them removes the schedule. A change to a schedule takes up to 15 minutes to reach Cloudflare.
- Releasing a change: CI is green, then migrations, then the deploy, to staging first, then production. Migrations are additive, so the old Worker runs on the new schema in between. `wrangler rollback` goes back to the old code, not the old data.
- Keep bot protection off for `/api/`: the app is not a browser.

## Running it

| What | How |
|---|---|
| The daily job (03:00 UTC) | Removes expired invitations, deleted notes and accounts, old backups and old sign-out records, and moves rows to a new note key. The admin dashboard warns when it is more than 2 days old. [Design 12.1](docs/02-design.md#121-daily-job) |
| The weekly copy | `npm run export-backup` writes the database to `weekly-backup/` (git-ignored; keep the laptop's disk encrypted) and keeps the last 2 copies. D1 answers no queries while it exports, so run it at a quiet hour. `-- --env staging` for staging. [Design 12.5](docs/02-design.md#125-a-copy-outside-cloudflare) |
| Checking a copy | Set `NOTE_KEY_1` (and any other key) in the environment, then `npm run check-export`. It decrypts every note and backup in memory and prints counts only |
| Restoring | `npx wrangler d1 time-travel info DB -c wrangler.local.jsonc` before a risky change to note the bookmark; `... time-travel restore DB --bookmark=<bookmark> -c wrangler.local.jsonc` to go back. It rewinds every account and answers yes by itself in a script, so read the bookmark first. Time Travel keeps 7 days on the free plan. [Design 12.2](docs/02-design.md#122-restore) |
| Replacing the note key | `wrangler secret put NOTE_KEY_2`; the daily job moves rows to it a few at a time (for a faster move, use a `*/5 * * * *` schedule for a while); when the log shows `left: 0`, `wrangler secret delete NOTE_KEY_1`. Keep the old key while an older copy or Time Travel can still bring back rows under it. [Design 8.5](docs/02-design.md#85-encryption-of-note-text) |
| Watching it | `/admin` shows the database size, accounts and the last daily job; `wrangler tail` shows the Worker's request line (route, status, time, account id, no location). Put a free uptime check on `/health` |
| Before going public or releasing | `npm run check-history` looks through every commit for ids and secrets. The checklist of [design 8.8](docs/02-design.md#88-checked-before-version-10) |

### Weekly backup

Run it once a week, by hand: nothing schedules it.

```powershell
npm run export-backup
```

The steps to check a copy with the note key are in the [developer guide](docs/DEVELOPER.md#weekly-backup).

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Local server on port 8099, with the scheduled-job URL. It uses `wrangler.dev.jsonc`, which also reads `NOTE_KEY_1` from `.dev.vars`; keep the two wrangler files in step (a test checks) |
| `npm test` | All tests (Vitest, in the Workers runtime, against a real local D1) |
| `npm run typecheck` | Types for the Worker and the browser code |
| `npm run build` | Bundles `client/` into `public/app/` (`dev` and `deploy` do it themselves) |
| `npm run migrate:local` | Applies the migrations to the local database |
| `npm run invite` / `npm run seed` | Invitation link / test account (local) |
| `npm run contract` | Makes the desktop app's calls against a running server |
| `npm run export-backup` / `npm run check-export` | The weekly copy and its check |
| `npm run check-history` | Looks for ids and secrets in the git history |
| `npm run ping:dev` / `npm run ping:migrate:local` | The usage ping Worker on port 8098, and its local database |

## Usage ping

[`ping/`](ping/README.md) is a second, separate Worker with its own database: the daily count of the 2ndDesktop app. It shares the tools and tests here. DeskNotes reads its totals for one admin page, `/admin/usage`, and shares nothing else with it.

## Repositories

| Part | Where |
|---|---|
| Server and web pages | This repository. Public while being built, private from version 1.0 |
| Windows and Mac app | [tuangatech/desknotes](https://github.com/tuangatech/desknotes), public. Work on it starts after server 1.0 |

## Documents

- [Developer guide](docs/DEVELOPER.md): environments, tools and the commands to run, test and deploy.
- [Server spec](docs/01-server-specs.md): what the server does: accounts, limits, API, saving rules, pages and open questions.
- [Design](docs/02-design.md): how it is built: architecture, data model, local development, deployment, operations and tests.
- [Implementation plan](docs/03-implementation-plan.md): the phases and steps, and what is done.

## Build plan

Progress is tracked in the [implementation plan](docs/03-implementation-plan.md).

| Step | Content | |
|---|---|---|
| Set-up | Cloudflare account, empty project, CI | done |
| S0 | Spike on a free Worker to check the platform's limits | done |
| S1 | Notes API, saving rules and limits | done |
| S2 | Invitations, sign-in, account page and tokens | done |
| S3 | Homepage, guide and note pages | done |
| S4 | Admin pages | done |
| S5 | Daily clean-up, copy outside Cloudflare, restore, key rotation | done, except the uptime check (S5.6) |
| S6 | Version 1.0: domain, Access, final pages, private repository | to do |

## Licence and contributions

No licence is given: all rights reserved. Pull requests are not accepted.
