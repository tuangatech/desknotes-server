// vitest.config.ts
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { randomBytes } from "node:crypto";
import { defineConfig } from "vitest/config";

export default defineConfig(async () => {
  const migrations = await readD1Migrations("./migrations");
  // A note key of the tests' own, new on every run: they never depend on .dev.vars. Wrangler looks
  // for the required secrets in the environment when there is no such file, as in CI.
  const noteKey = randomBytes(32).toString("base64url");
  process.env["NOTE_KEY_1"] = noteKey;
  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: "./wrangler.jsonc" },
        miniflare: { bindings: { TEST_MIGRATIONS: migrations, NOTE_KEY_1: noteKey } },
      }),
    ],
    // The Worker logs a line for every request; show them for failed tests only.
    test: { setupFiles: ["./tests/apply-migrations.ts"], silent: "passed-only" as const },
  };
});
