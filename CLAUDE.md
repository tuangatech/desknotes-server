# CLAUDE.md

## Overview

**DeskNotes Community server:** a free, invite-only, multi-user service for short plain-text notes, with web pages and an API for the desktop app. TypeScript and Hono on Cloudflare Workers, D1, on the free plan. `ping/` is a second Worker with its own database, the daily usage count.

| Read | For |
|---|---|
| `docs/DEVELOPER.md` | Environments, commands to run, test and deploy, secrets |
| `docs/01-server-specs.md` | What the server does. Wins over the design on behaviour |
| `docs/02-design.md` | How it is built |
| `docs/03-implementation-plan.md` | Order of work and what is done |
| `TODO.md` | Open fixes and what was deployed when |

## Layout

`src/` the Worker (`api/`, `web/`, `admin/`, `auth/`, `db/`, `notes/`, `jobs/`, `http/`), `client/` browser code bundled into `public/app/`, `migrations/`, `tests/`, `scripts/`.

## Rules that must hold

- No account reaches another's data. A `db/` function for a user's notes takes the account first, and every statement names it.
- Note text and titles are encrypted in the database. No admin page shows them. Never log note text, keys, tokens or cookies.
- The note count and daily write limits are held by the statement or batch that writes, not by a read before it (design 6).
- A change to the schema is a new migration. Do not edit an applied one.
- `wrangler.dev.jsonc` follows `wrangler.jsonc`; `src/http/headers.ts` and `public/_headers` say the same.
- **The repository is public until 1.0:** no secrets, account or database ids, private addresses or personal data. Spec and design describe this project only.

## Coding standard

- TypeScript strict, no `any`. Small modules with one job.
- Each file starts with a comment saying what it is for, with the spec or design section. Comments say why.
- LF line endings in note text. Add a dependency only when a few lines of code would not do.

## Workflow

- Read existing files before writing code. Prefer editing over rewriting.
- For non-trivial tasks: discuss impact, plan the affected code, update the docs, then implement.
- Push back with evidence when appropriate.
- Never call a task done without proof. Say what was not tested.
- Run `npm run typecheck` and `npm test` before every commit, and add a test for each new case, above all for auth, limits, saving and account isolation. A commit that changes only Markdown files needs neither run.
- Commit, push, merge and deploy only when asked. Deploy to staging first; production needs its own yes. Secrets are set by the owner.
- Exception: after merging a PR or deploying, update `TODO.md` (done, with date and time), commit and push.
- The Mac cannot open PRs: when asked, the Windows session opens, reviews and merges its branches.
- No AI attribution lines in commits, PRs, code or docs.
- User instructions always override this file.
