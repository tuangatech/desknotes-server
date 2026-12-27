# Developer guide

How to run, test and deploy this repository. What the server does is in the [spec](01-server-specs.md), how it is built in the [design](02-design.md), what is left in the [plan](03-implementation-plan.md).

## What is deployed

| Worker | Code and config | Database | State |
|---|---|---|---|
| `desknotes-staging` | `src/`, `wrangler.jsonc` (`env.staging`) | `desknotes-staging` | Live, test data only |
| `desknotes` (production) | `src/`, `wrangler.jsonc` | `desknotes` | **Not set up** |
| `usage-ping-staging` | `ping/`, `ping/wrangler.jsonc` (`env.staging`) | `usage-ping-staging` | Live |
| `usage-ping` | `ping/`, `ping/wrangler.jsonc` | `usage-ping` | Live, used by released apps |

Addresses are `https://<worker>.<subdomain>.workers.dev`. There is no domain yet.

- Both DeskNotes environments also read `usage-ping` (binding `PING_DB`) for `/admin/usage`. Staging shows the real counts until production exists.
- The free plan's daily limits are shared by all Workers in the account.
- `/admin` on a deployed Worker is behind Cloudflare Access (Zero Trust, paths `admin` and `admin/*`), and the Worker checks Access's token.

## Tools

- **Node.js** 22.19 or later (CI uses 24). `npm ci` installs everything else.
- **Wrangler** (`npx wrangler …`) is the Cloudflare CLI used here. It may warn that `cf` is now recommended: ignore it. Do not install `cf` or migrate the config unless the owner asks.
- **Vitest** runs the tests in the Workers runtime against a local D1. **esbuild** bundles `client/` into `public/app/`.
- **GitHub CLI** (`gh`) for pull requests.

## Files that stay out of git

| File | Holds |
|---|---|
| `.dev.vars` | Local secrets: `NOTE_KEY_1`, `SESSION_SECRET`, `ADMIN_EMAILS` |
| `wrangler.local.jsonc`, `ping/wrangler.local.jsonc` | The `.jsonc` file of the same folder with `account_id` and the real `database_id` values |

**Every remote command needs `-c` with the local file.** The repository is public for now: commit no secrets, account or database ids, or private addresses.

## Run locally

First make `.dev.vars` ([README](../README.md#running-it-locally)). The commands are the same on a Mac or Linux; the README notes the two differences (`curl`, and a proxy that inspects TLS). Then:

```powershell
npm ci
```

```powershell
npm run migrate:local
```

```powershell
npm run invite -- --local you@example.com
```

```powershell
npm run dev
```

The server is at `http://127.0.0.1:8099`. `/admin` works locally without Access, for an account listed in `ADMIN_EMAILS`.

The usage ping runs on port 8098 and shares the local data:

```powershell
npm run ping:migrate:local
```

```powershell
npm run ping:dev
```

`npm run dev` uses `wrangler.dev.jsonc`: a change to `wrangler.jsonc` is made there too.

## Test

Run the first two before every commit.

```powershell
npm run typecheck
```

```powershell
npm test
```

With `npm run dev` running, the API calls of the desktop app:

```powershell
npm run contract
```

Before anything is made public:

```powershell
npm run check-history
```

`bash scripts/ci-contract.sh` does the same in one go, as CI does: it starts a local server with throw-away secrets, runs the contract and stops it. It refuses to run if a `.dev.vars` exists.

CI (`.github/workflows/check.yml`) runs on pull requests and on `main`: typecheck, build, test, the contract script, audit.

## Deploy

Deploy only when the owner asks. Order: tests and CI pass, then migrations, then secrets if new, then the deploy, to staging first. Cloudflare runs whatever was deployed last, whichever branch it came from.

Sign in once with `npx wrangler login`.

### DeskNotes, staging

```powershell
npx wrangler d1 migrations apply DB --remote --env staging -c wrangler.local.jsonc
```

```powershell
npx wrangler deploy --env staging -c wrangler.local.jsonc
```

For production, leave out `--env staging`. The first set-up is in the [README](../README.md#deploying) and [design section 11](02-design.md#11-deployment).

### Usage ping

```powershell
npx wrangler d1 migrations apply usage-ping-staging --remote -c ping/wrangler.local.jsonc --env staging
```

```powershell
npx wrangler deploy -c ping/wrangler.local.jsonc --env staging
```

For production, use `usage-ping` and leave out `--env staging`. Details: [ping/README.md](../ping/README.md).

## Secrets

The owner sets them; values are never put in chat, files in git or logs. Each command asks for the value.

| Secret | For |
|---|---|
| `SESSION_SECRET` | Signing cookies (32 random bytes) |
| `NOTE_KEY_1`, `NOTE_KEY_2`, … | Encrypting notes. Keep a copy in a password manager ([design 8.5](02-design.md#85-encryption-of-note-text)) |
| `ADMIN_EMAILS` | Who is an admin |
| `ACCESS_TEAM_DOMAIN` | `https://<team>.cloudflareaccess.com` |
| `ACCESS_AUD` | The Access application's AUD tag |

```powershell
npx wrangler secret put ACCESS_AUD --env staging -c wrangler.local.jsonc
```

```powershell
npx wrangler secret list --env staging -c wrangler.local.jsonc
```

## Look at a deployment

```powershell
npx wrangler tail --env staging -c wrangler.local.jsonc
```

```powershell
npx wrangler deployments list --env staging -c wrangler.local.jsonc
```

`npx wrangler rollback` (same flags) goes back to older code, not older data.

**`/admin` says `{"error":"not found"}`** after the Access login. The Worker gives the same reply for each of these:

1. You are not signed in to DeskNotes in this browser. Sign in at `/signin` first.
2. That account's email is not in `ADMIN_EMAILS`. The account page shows **Admin pages** when it is.
3. `ACCESS_TEAM_DOMAIN` or `ACCESS_AUD` is missing or wrong. `wrangler tail` shows a line `"access":"refused"` with the reason.
