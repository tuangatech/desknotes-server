# Usage ping

The daily count that 2ndDesktop sends: a second Worker in this repository, with its own D1 database. It shares only the tools and the Cloudflare account with Desktop Kit.

## The request

`POST /v1/ping` with `Content-Type: application/json`, a body of at most 256 bytes and exactly these fields:

```json
{ "v": 1, "scene": "farmhouse", "app": "0.4.1", "os": "win32", "mode": "desktop", "firstThisMonth": false, "id": "3f2b8c1a-9d4e-4f6a-8b2c-1e5d7a9c0b3f" }
```

| Field | Allowed |
|---|---|
| `v` | `1` |
| `scene` | `fishtank`, `farmhouse`, `lake`, `other` (a new one is added in `src/ping.ts` and deployed before the app that sends it) |
| `app` | `1.2.3` or `1.2.3-beta.1`, at most 40 characters |
| `os` | `win32`, `darwin` |
| `mode` | `desktop`, `window` |
| `firstThisMonth` | `true` or `false` |
| `id` | A random version 4 UUID in lower case (`crypto.randomUUID()`) |

The app makes its `id` itself, not from anything about the computer or the user, keeps it with the day and month last sent, and makes a new one in each new month. A second ping with the same `id` on one UTC day is answered `204` and not counted.

Answers, with no body: `204` counted, `400` wrong, `413` too big, `429` over 5 a minute from one address (an IPv6 address counts as its /64), `503` the server failed. Once 10 000 pings have been taken in a UTC day (`MAX_PINGS_DAY`) a ping is still answered `204`, but writes nothing. At most 50 app versions a day are counted by name (`MAX_VERSIONS_DAY`); further ones are counted as `other`. Both limits are there because the address is public, and the free plan's 100 000 rows written a day are shared with Desktop Kit. `GET /health` answers `200` when the database works. Nothing reads the counts over HTTP.

What is kept: daily totals by scene, version, system, mode and country, and the ids that pinged today. The daily job (00:05 UTC) removes the ids and the version list of earlier days, so none is kept longer than a day and five minutes. The day's ceiling count holds no id, and is kept for 30 days so that `/admin/usage` can say on which days counting stopped. No IP address, user agent or body is stored or logged; Cloudflare works out the country.

The admin pages of Desktop Kit show the totals at `/admin/usage`: that Worker is bound to this database as `PING_DB` and only reads it. Until Desktop Kit is in production, staging's `PING_DB` is the production ping database, so its page shows the real counts and not those of the staging ping.

## Run it here

```powershell
npm run ping:migrate:local
```

```powershell
npm run ping:dev
```

It listens on `http://127.0.0.1:8098`. Its data is kept with that of `npm run dev`, so `/admin/usage` there shows these pings.

## Deploy

Once, create the two databases:

```powershell
npx wrangler d1 create usage-ping-staging --location=enam
```

```powershell
npx wrangler d1 create usage-ping --location=enam
```

A change that adds a migration (the day's ceiling, `0003`) is applied to each database **before** the Worker that needs it is deployed, with the `migrations apply` command below.

Copy `wrangler.jsonc` to `wrangler.local.jsonc` in this folder (git ignores it) and put in `account_id` and the two `database_id` values. The `PING_DB` bindings of Desktop Kit' `wrangler.local.jsonc` take these ids (for now both the production one), before Desktop Kit is next deployed. Then, for staging (leave out `--env staging` for production):

```powershell
npx wrangler d1 migrations apply usage-ping-staging --remote -c ping/wrangler.local.jsonc --env staging
```

```powershell
npx wrangler deploy -c ping/wrangler.local.jsonc --env staging
```

`workers_dev` stays on after a domain is added: apps already installed keep posting to the old address.

## Read the counts

On `/admin/usage`, or here:

```powershell
npx wrangler d1 execute usage-ping --remote -c ping/wrangler.local.jsonc --command "SELECT day, scene, sum(pings) FROM ping_counts GROUP BY day, scene ORDER BY day DESC, scene"
```

For monthly active installs, sum `month_first` by `substr(day, 1, 7)`.
