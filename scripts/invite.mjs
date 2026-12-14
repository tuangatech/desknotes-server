// scripts/invite.mjs
// Writes an invitation to the database with wrangler and prints the link (spec 4.1, design 11.3).
// For an address that already has an account it is a New link, which replaces the account key.
//
//   npm run invite -- --local you@example.com
//   npm run invite -- --url https://<domain> you@example.com            (production)
//   npm run invite -- --env staging --url https://<address> you@example.com
//
// Without --local it uses wrangler.local.jsonc, which holds the real database ids.

import { spawnSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { SETTINGS } from "../src/settings.ts";
import { emailFrom, invitationSql } from "./invite-sql.ts";

const USAGE = "Usage: npm run invite -- (--local | [--env staging] --url https://<address>) you@example.com";

/** Says why nothing was done, and stops. */
function fail(message) {
  console.error(message);
  process.exit(1);
}

let args;
try {
  args = parseArgs({
    allowPositionals: true,
    options: { local: { type: "boolean" }, env: { type: "string" }, url: { type: "string" } },
  });
} catch (error) {
  fail(`${error.message}\n${USAGE}`);
}
const { values, positionals } = args;

const email = emailFrom(positionals[0] ?? "");
if (positionals.length !== 1 || !email) fail(USAGE);
if (values.env !== undefined && values.env !== "staging") fail(USAGE);
if (!values.local && !values.url) fail(USAGE);
const url = (values.url ?? "http://127.0.0.1:8099").replace(/\/+$/, "");
if (!URL.canParse(url)) fail(USAGE);

const code = randomBytes(32).toString("base64url");
const sql = invitationSql({
  accountId: randomUUID(),
  email,
  codeHash: createHash("sha256").update(code).digest("hex"),
  maxAccounts: SETTINGS.max_accounts.default,
}).join(";\n");

const database = values.env === "staging" ? "desknotes-staging" : "desknotes";
const where = [
  values.local ? "--local" : "--remote",
  ...(values.env ? ["--env", values.env] : []),
  ...(values.local ? [] : ["-c", "wrangler.local.jsonc"]),
];
const root = fileURLToPath(new URL("..", import.meta.url));
const wrangler = fileURLToPath(new URL("../node_modules/wrangler/bin/wrangler.js", import.meta.url));
const run = spawnSync(process.execPath, [wrangler, "d1", "execute", database, ...where, "--json", "--command", sql], {
  cwd: root,
  encoding: "utf8",
});

if (run.status !== 0) {
  fail(`${run.stdout}${run.stderr}\nThe invitation was not written. Have the migrations been applied?`);
}

let status;
try {
  status = JSON.parse(run.stdout).at(-1).results[0]?.status;
} catch {
  fail(`${run.stdout}\nThe reply of wrangler was not understood.`);
}
if (!status) fail("No invitation made: the number of accounts is at max_accounts.");

console.log(
  status === "invited" ? `Invitation for ${email}` : `New link for ${email}, whose account is ${status}`,
);
console.log(`Link (works once, for 7 days): ${url}/invite#${code}`);
