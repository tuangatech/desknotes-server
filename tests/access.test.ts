// tests/access.test.ts
// The admin pages refuse a request that did not come through Cloudflare Access (design 8.6).

import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { passedAccess } from "../src/admin/access";
import { ACCESS_ENV, accessToken } from "./access-helpers";
import { browse, newAccount, signInAs } from "./helpers";

const with_ = (token: string | null, url = "https://example.com/admin") =>
  new Request(url, token === null ? {} : { headers: { "Cf-Access-Jwt-Assertion": token } });

const past = Math.floor(Date.now() / 1000) - 60;

describe("passedAccess", () => {
  it("lets a token of this application through", async () => {
    expect(await passedAccess(ACCESS_ENV, with_(await accessToken()))).toBe(true);
    const slash = { ...ACCESS_ENV, ACCESS_TEAM_DOMAIN: `${ACCESS_ENV.ACCESS_TEAM_DOMAIN}/` };
    expect(await passedAccess(slash, with_(await accessToken()))).toBe(true);
  });

  it("refuses no token, a changed one, another application's, another team's, an old one and one without an end", async () => {
    const [head, , signature] = (await accessToken()).split(".");
    const [, otherBody] = (await accessToken({ email: "someone@example.com" })).split(".");
    for (const token of [
      null,
      "not.a.token",
      `${head}.${otherBody}.${signature}`,
      await accessToken({ aud: ["another"] }),
      await accessToken({ iss: "https://other.cloudflareaccess.test" }),
      await accessToken({ exp: past }),
      await accessToken({ exp: undefined }),
    ]) {
      expect(await passedAccess(ACCESS_ENV, with_(token))).toBe(false);
    }
  });

  it("without the two secrets lets only a local address through", async () => {
    for (const settings of [{}, { ACCESS_AUD: ACCESS_ENV.ACCESS_AUD }]) {
      expect(await passedAccess(settings, with_(await accessToken()))).toBe(false);
      for (const host of ["localhost:8099", "127.0.0.1:8099", "[::1]:8099"]) {
        expect(await passedAccess(settings, with_(null, `http://${host}/admin`))).toBe(true);
      }
    }
  });
});

describe("/admin", () => {
  it("is not there for a signed-in admin whose request did not come through Access", async () => {
    await env.DB.prepare("DELETE FROM accounts WHERE email = 'admin@example.com'").run();
    const account = await newAccount();
    await env.DB.prepare("UPDATE accounts SET email = 'admin@example.com' WHERE id = ?1").bind(account.id).run();
    const cookie = await signInAs(account.id);
    expect((await browse(cookie, "GET", "/admin")).status).toBe(200);
    const forged = { "Cf-Access-Jwt-Assertion": await accessToken({ aud: ["another"] }) };
    expect((await browse(cookie, "GET", "/admin", { headers: forged })).status).toBe(404);
    expect((await browse(cookie, "GET", "/admin/usage.csv", { headers: forged })).status).toBe(404);
  });
});
