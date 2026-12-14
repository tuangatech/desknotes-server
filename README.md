# DeskNotes Community: server

A free, invite-only note service that keeps a few small plain-text notes in step between a Windows or Mac app and a web page, including on a phone. It is built to run on Cloudflare's free plan.

**Status:** the notes API and accounts (build steps S1 and S2) work on a local server: invitations, signing in, the account page with computer tokens and data download, and reading and saving notes with backups, limits and encrypted storage. The note pages, the rest of the website and the admin pages are not built, and nothing is deployed.

## What it will do

- Accounts by invitation. The server holds no passwords and sends no email.
- A few plain-text notes per account, including **Focus** notes (a very short task list).
- Sync between computers and the web page. The last save wins, and replaced text is kept as a backup.
- Admin pages for invitations, account management and limits. They never show the text of a note.

Note text is encrypted in the database, but notes are **not** end-to-end encrypted: whoever runs the server, and Cloudflare, can read them.

The limits for free accounts are in [section 4.4 of the spec](docs/01-server-specs.md#44-limits-per-account).

## Stack

Cloudflare Workers with TypeScript, Hono, D1 (SQLite) and Cron Triggers. Tests with Vitest.

## Running it locally

Needs Node.js 22.19 or later. No Cloudflare account is needed.

Make a file `.dev.vars` in the project folder. Git ignores it.

```
NOTE_KEY_1=<32 random bytes in base64url>
SESSION_SECRET=<32 random bytes in base64url>
```

This prints a suitable value; use a different one for each:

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

`invite` prints a link. Open it, press **Accept**, save the account key, and make a token on the account page. The server is at `http://127.0.0.1:8099`; try `/health`, or:

```powershell
curl.exe -H "Authorization: Bearer <token>" http://127.0.0.1:8099/api/v1/notes
```

`npm run invite` again for the same address gives a new link, for a lost key. `npm run seed -- test@example.com` is a shortcut that makes a test account and prints its token without the browser.

`npm test` runs the tests and `npm run typecheck` checks the types. With the server running, `npm run contract` makes the desktop app's calls against it, with a throw-away account.

## Repositories

| Part | Where |
|---|---|
| Server and web pages | This repository. Public while being built, private from version 1.0 |
| Windows and Mac app | [tuangatech/desknotes](https://github.com/tuangatech/desknotes), public. Work on it starts after server 1.0 |

## Documents

- [Server spec](docs/01-server-specs.md): what the server does: accounts, limits, API, saving rules, pages and open questions.
- [Design](docs/02-design.md): how it is built: architecture, data model, local development, deployment, operations and tests.
- [Implementation plan](docs/03-implementation-plan.md): the phases and steps, and what is done.

## Build plan

Progress is tracked in the [implementation plan](docs/03-implementation-plan.md).

| Step | Content |
|---|---|
| Set-up | Cloudflare account, empty project, CI |
| S0 | Spike on a free Worker to check the platform's limits |
| S1 | Notes API, saving rules and limits |
| S2 | Invitations, sign-in, account page and tokens |
| S3 | Homepage, guide and note pages |
| S4 | Admin pages |
| S5 | Daily clean-up and restore |
| S6 | Version 1.0 |

Deployment and restore steps will be added here as the code is written.

## Licence and contributions

No licence is given: all rights reserved. Pull requests are not accepted.
