// scripts/seed.mjs
// Makes a test account, with its "main" note and a computer token, in the local database.
// Run it again for the same address to get another token. It never touches a deployed database.
//
//   npm run seed -- test@example.com ["Work laptop"]

import { spawnSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

const [address = "", name = "Test computer"] = process.argv.slice(2);
const email = address.toLowerCase();

// Both go into SQL text below, so only plain characters are let through.
if (!/^[a-z0-9._+-]+@[a-z0-9.-]+$/.test(email) || !/^[A-Za-z0-9 ._-]{1,32}$/.test(name)) {
  console.error('Usage: npm run seed -- test@example.com ["Computer name"]');
  process.exit(1);
}

const token = `dn_${randomBytes(32).toString("base64url")}`;
const hash = createHash("sha256").update(token).digest("hex");

const sql = `
INSERT INTO accounts (id, email, status, terms_accepted_at)
VALUES ('${randomUUID()}', '${email}', 'active', datetime('now'))
ON CONFLICT (email) DO NOTHING;
INSERT INTO notes (account_id, uid)
SELECT id, 'main' FROM accounts WHERE email = '${email}'
ON CONFLICT (account_id, uid) DO NOTHING;
INSERT INTO tokens (hash, id, account_id, name)
SELECT '${hash}', '${randomUUID()}', id, '${name}' FROM accounts WHERE email = '${email}';
`;

const root = fileURLToPath(new URL("..", import.meta.url));
const wrangler = fileURLToPath(new URL("../node_modules/wrangler/bin/wrangler.js", import.meta.url));
const run = spawnSync(process.execPath, [wrangler, "d1", "execute", "desknotes", "--local", "--command", sql], {
  cwd: root,
  encoding: "utf8",
});

if (run.status !== 0) {
  console.error(run.stdout, run.stderr);
  console.error("Seeding failed. Has `npm run migrate:local` been run?");
  process.exit(1);
}

console.log(`Test account: ${email}`);
console.log(`Token (shown once): ${token}`);
