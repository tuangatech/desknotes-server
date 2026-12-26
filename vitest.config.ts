// vitest.config.ts
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { randomBytes } from "node:crypto";
import { defineConfig } from "vitest/config";

export default defineConfig(async () => {
  const migrations = await readD1Migrations("./migrations");
  const pingMigrations = await readD1Migrations("./ping/migrations");
  // Secrets of the tests' own, new on every run: they never depend on .dev.vars. Wrangler looks
  // for the required secrets in the environment when there is no such file, as in CI.
  const secrets = {
    NOTE_KEY_1: randomBytes(32).toString("base64url"),
    SESSION_SECRET: randomBytes(32).toString("base64url"),
    ADMIN_EMAILS: "admin@example.com",
  };
  Object.assign(process.env, secrets);
  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: "./wrangler.jsonc" },
        miniflare: { bindings: { TEST_MIGRATIONS: migrations, TEST_PING_MIGRATIONS: pingMigrations, ...secrets } },
      }),
    ],
    // The Worker logs a line for every request; show them for failed tests only.
    test: { setupFiles: ["./tests/apply-migrations.ts"], silent: "passed-only" as const },
  };
});
