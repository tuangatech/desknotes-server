# Developer guide

How to run, test and deploy this repository. What the server does is in the [spec](01-server-specs.md), how it is built in the [design](02-design.md), what is left in the [plan](03-implementation-plan.md).

## What is deployed

| Worker | Code and config | Database | State |
|---|---|---|---|
| `desknotes-staging` | `src/`, `wrangler.jsonc` (`env.staging`) | `desknotes-staging` | Live, test data only |
| `desknotes` (production) | `src/`, `wrangler.jsonc` | `desknotes` | Live, set up on 2026-12-27 |
| `usage-ping-staging` | `ping/`, `ping/wrangler.jsonc` (`env.staging`) | `usage-ping-staging` | Live |
| `usage-ping` | `ping/`, `ping/wrangler.jsonc` | `usage-ping` | Live, used by released apps |

Addresses are `https://<worker>.<subdomain>.workers.dev`. There is no domain yet.

- Both Desktop Kit environments also read `usage-ping` (binding `PING_DB`) for `/admin/usage`. The real counts are on both.
- The free plan's daily limits are shared by all Workers in the account.
- `/admin` on a deployed Worker is behind Cloudflare Access (Zero Trust, paths `admin` and `admin/*`), and the Worker checks Access's token.

## Tools

- **Node.js** 24 or later (CI uses 26). `npm ci` installs everything else.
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

Run the first two before every commit, unless it changes only Markdown files.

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

### Sign in to Cloudflare

Once per computer. On a new one, have ready:

- **Node.js** 24 or later and git.
- This repository, with `npm ci` run in it: `npx wrangler` then uses the version the repository pins. No global install.
- A **Cloudflare login** that is a member of the account holding the Workers, with its second factor.
- A **browser on the same computer**. Wrangler waits for the answer on `localhost:8976`.
- Behind a proxy that inspects TLS, `NODE_EXTRA_CA_CERTS` set to the proxy's root certificate file.

```powershell
npx wrangler login
```

Approve the request in the browser, then check which account you are in:

```powershell
npx wrangler whoami
```

- Without a browser there (SSH, a container), use `npx wrangler login --device` and approve on another device.
- The sign-in is kept in a file in your user profile (on Windows `%APPDATA%\xdg.config\.wrangler\config\default.toml`), or in the OS keychain with `--use-keyring`. Never copy it into the repository. `npx wrangler logout` removes it.

The sign-in is not enough for remote commands: the two `wrangler.local.jsonc` files are not in git ([above](#files-that-stay-out-of-git)). Copy them from your other computer by a private route, or make them again from the `.jsonc` file beside each, with `account_id` from `whoami` and the `database_id` values from:

```powershell
npx wrangler d1 list
```

Secrets stay in Cloudflare and are not set again.

### Desktop Kit, staging

```powershell
npx wrangler d1 migrations apply DB --remote --env staging -c wrangler.local.jsonc
```

```powershell
npx wrangler deploy --env staging -c wrangler.local.jsonc
```

For production, leave out `--env staging` and pass `--env=""`.

### Desktop Kit, first set-up of production

Once, by the owner. Background: [design section 11](02-design.md#11-deployment). Sign in first (above). The server's address is stored by users' apps, so a domain is best in place before they connect.

**1. Database**

```powershell
npx wrangler d1 create desknotes --location=enam
```

Wrangler offers to add it to a config file: answer **no**. Its edit goes to the public `wrangler.jsonc`, reformats the file and may use the wrong binding name. Instead, put the printed `database_id` in `wrangler.local.jsonc`, in the top-level `DB` entry.

**2. Tables**

```powershell
npx wrangler d1 migrations apply DB --remote -c wrangler.local.jsonc --env=""
```

**3. Secrets**

New values, not staging's. This makes one, for `SESSION_SECRET` and again for `NOTE_KEY_1`:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
```

Put `NOTE_KEY_1` in a password manager before setting it: without it the notes cannot be read.

```powershell
npx wrangler secret put SESSION_SECRET -c wrangler.local.jsonc --env=""
```

The first `secret put` offers to create the `desknotes` Worker: answer yes.

```powershell
npx wrangler secret put NOTE_KEY_1 -c wrangler.local.jsonc --env=""
```

```powershell
npx wrangler secret put ADMIN_EMAILS -c wrangler.local.jsonc --env=""
```

**4. Access for `/admin`**

In Zero Trust, add a self-hosted application `desknotes`: subdomain `desknotes`, the account's `workers.dev` domain, paths `admin` and `admin/*`, and an Allow policy for the admins' email addresses. Then set the team domain and this application's AUD tag (not staging's):

```powershell
npx wrangler secret put ACCESS_TEAM_DOMAIN -c wrangler.local.jsonc --env=""
```

```powershell
npx wrangler secret put ACCESS_AUD -c wrangler.local.jsonc --env=""
```

Check that all five names are there:

```powershell
npx wrangler secret list -c wrangler.local.jsonc --env=""
```

**5. Deploy**

```powershell
npm run build
```

```powershell
npx wrangler deploy -c wrangler.local.jsonc --env=""
```

**6. Check and first admin**

`/health` answers 200, and `/admin` signed out goes to the Access login. Invite yourself:

```powershell
npm run invite -- --url https://desknotes.<subdomain>.workers.dev you@example.com
```

Accept, keep the account key, sign in and open `/admin`. Set the contact address at `/admin/settings`.

**7. Before inviting others:** take a first backup (`npm run export-backup`), add an uptime check on `/health`, turn on two-factor sign-in for the Cloudflare and GitHub logins, and decide on Workers Paid ([TODO](../TODO.md)).

### Usage ping

```powershell
npx wrangler d1 migrations apply usage-ping-staging --remote -c ping/wrangler.local.jsonc --env staging
```

```powershell
npx wrangler deploy -c ping/wrangler.local.jsonc --env staging
```

For production, use `usage-ping` and leave out `--env staging`. Details: [ping/README.md](../ping/README.md).

### Weekly backup

Run by hand, once a week; nothing schedules it. It exports the production database to `weekly-backup/` (git-ignored) and keeps the last 2 copies. The database answers no queries while it exports, so pick a quiet hour.

```powershell
npm run export-backup
```

Now and then, check that the note key opens the copy. Paste the key from the password manager at the prompt, so that it stays out of the command history; set `NOTE_KEY_2` and later ones the same way if there are more.

```powershell
$env:NOTE_KEY_1 = Read-Host "Paste NOTE_KEY_1"
```

```powershell
npm run check-export
```

```powershell
Remove-Item Env:NOTE_KEY_1
```

It should end with `OK: the key opens what was exported.` A copy holds email addresses in plain text: keep the disk encrypted, do not share the file, and keep a second copy somewhere else. For staging, add `-- --env staging` to both `npm run` commands. Background: [design 12.5](02-design.md#125-a-copy-outside-cloudflare).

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

1. You are not signed in to Desktop Kit in this browser. Sign in at `/signin` first.
2. That account's email is not in `ADMIN_EMAILS`. The account page shows **Admin pages** when it is.
3. `ACCESS_TEAM_DOMAIN` or `ACCESS_AUD` is missing or wrong. `wrangler tail` shows a line `"access":"refused"` with the reason.
