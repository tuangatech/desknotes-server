// tests/apply-migrations.ts
import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";

await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
// The database of the usage ping (ping/), which the admin pages read.
await applyD1Migrations(env.PING_DB, env.TEST_PING_MIGRATIONS);
