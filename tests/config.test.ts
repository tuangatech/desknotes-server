// tests/config.test.ts
// What the deploy configuration must say (design 8.3, 8.8, 11.3, 12.1): a slip in it is not seen by any other test.

import { describe, expect, it } from "vitest";
import packageText from "../package.json?raw";
import devRaw from "../wrangler.dev.jsonc?raw";
import raw from "../wrangler.jsonc?raw";

interface Config {
  preview_urls?: boolean;
  observability?: { enabled?: boolean; logs?: { invocation_logs?: boolean } };
  triggers?: { crons?: string[] };
  secrets?: { required?: string[] };
  d1_databases?: { binding: string; database_name: string; database_id: string }[];
  env?: Record<string, Config>;
}

/** The file without its comment lines. */
const config = JSON.parse(raw.replace(/^\s*\/\/.*$/gm, "")) as Config;
const staging = config.env!.staging!;
const dev = JSON.parse(devRaw.replace(/^\s*\/\/.*$/gm, "")) as Config;
const packageJson = JSON.parse(packageText) as { scripts: Record<string, string> };

describe("wrangler.jsonc", () => {
  it("keeps preview addresses and invocation logs off, so no old version or IP address is reachable or recorded", () => {
    expect(config.preview_urls).toBe(false);
    expect(staging.preview_urls ?? false).toBe(false);
    expect(config.observability?.logs?.invocation_logs).toBe(false);
  });

  it("runs the daily job at 03:00 UTC in both environments: an environment does not inherit triggers", () => {
    expect(config.triggers?.crons).toEqual(["0 3 * * *"]);
    expect(staging.triggers?.crons).toEqual(["0 3 * * *"]);
  });

  it("requires the session secret and the admin addresses, and no note key, so that an old key can be retired", () => {
    for (const env of [config, staging]) {
      expect(env.secrets?.required?.sort()).toEqual(["ADMIN_EMAILS", "SESSION_SECRET"]);
    }
  });

  it("has a dev config that is the same but for requiring NOTE_KEY_1: wrangler reads only the listed names from .dev.vars", () => {
    const { env: _staging, secrets, ...deploy } = config;
    const { secrets: devSecrets, ...rest } = dev;
    expect(rest).toEqual(deploy);
    // Without NOTE_KEY_1 here, `npm run dev` has no note key and every save answers 503.
    expect(devSecrets?.required?.sort()).toEqual([...(secrets?.required ?? []), "NOTE_KEY_1"].sort());
    expect(packageJson.scripts.dev).toContain("-c wrangler.dev.jsonc");
  });

  it("holds no real database id: those stay in wrangler.local.jsonc", () => {
    for (const env of [config, staging]) {
      for (const db of env.d1_databases!) expect(db.database_id).toMatch(/^local(-ping)?(-staging)?$/);
    }
    expect(raw).not.toMatch(/\b[0-9a-f]{32}\b|"account_id"/);
  });

  it("gives staging its own database", () => {
    expect(staging.d1_databases![0]!.database_name).not.toBe(config.d1_databases![0]!.database_name);
  });
});
