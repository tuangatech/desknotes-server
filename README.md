# DeskNotes Community: server

A free, invite-only note service that keeps a few small plain-text notes in step between a Windows or Mac app and a web page, including on a phone. It is built to run on Cloudflare's free plan.

**Status:** project skeleton only. It answers `/health`; nothing of the service is built or deployed yet.

## What it will do

- Accounts by invitation. The server holds no passwords and sends no email.
- A few plain-text notes per account, including **Focus** notes (a very short task list).
- Sync between computers and the web page. The last save wins, and replaced text is kept as a backup.
- Admin pages for invitations, account management and limits. They never show the text of a note.

Note text is encrypted in the database, but notes are **not** end-to-end encrypted: whoever runs the server, and Cloudflare, can read them.

The limits for free accounts are in [section 5.4 of the spec](docs/01-server-specs.md#54-limits-per-account).

## Planned stack

Cloudflare Workers with TypeScript, Hono, D1 (SQLite) and Cron Triggers. Tests with Vitest.

## Running it locally

Needs Node.js 22.19 or later. No Cloudflare account is needed.

```powershell
npm install
npm run migrate:local
npm run dev
```

The server is at `http://127.0.0.1:8099/health`. `npm test` runs the tests and `npm run typecheck` checks the types.

## Repositories

| Part | Where |
|---|---|
| Server and web pages | This repository. Public while being built, private from version 1.0 |
| Windows and Mac app | A separate public repository, started after server 1.0 |

## Documents

- [Server spec](docs/01-server-specs.md): what the server does: accounts, limits, API, saving rules, pages and open questions.
- [Design](docs/02-design.md): how it is built: architecture, data model, local development, deployment, operations, tests and build plan.

## Build plan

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
