// scripts/export-backup.mjs
// The weekly copy of the database, kept on the owner's computer (design 12.5).
// It exports the deployed database, keeps the last 2 copies of it in the backup folder and removes
// the older ones. D1 answers no queries while it exports, so run it at a quiet hour.
//
//   npm run export-backup                       the production database
//   npm run export-backup -- --env staging      the staging database
//
// The folder is weekly-backup/ in the project (git-ignored), or the one in BACKUP_DIR.
// It prints counts and file names, never what is in the database.

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { backupDir, copiesOf, root } from "./backup-dir.mjs";

const KEEP = 2;

function fail(message) {
  console.error(message);
  process.exit(1);
}

const { values } = parseArgs({ options: { env: { type: "string" } } });
const env = values.env;
if (env !== undefined && !/^[a-z]+$/.test(env)) fail("--env takes a name such as staging.");

const config = join(root, "wrangler.local.jsonc");
if (!existsSync(config)) fail("wrangler.local.jsonc is missing: it holds the real database ids (design 10.1).");

mkdirSync(backupDir, { recursive: true });

// A folder inside the project must be one that git ignores, so that a copy can never be committed.
if (backupDir.startsWith(root)) {
  const ignored = spawnSync("git", ["check-ignore", "-q", backupDir], { cwd: root });
  if (ignored.status !== 0) fail(`${backupDir} is inside the project and git does not ignore it. Add it to .gitignore first.`);
}

const prefix = env ? `desknotes-${env}` : "desknotes";
const today = new Date().toISOString().slice(0, 10);
const target = join(backupDir, `${prefix}-${today}.sql`);
// Written beside the final name and renamed, so a failed run never replaces a good copy.
const partial = `${target}.partial`;
rmSync(partial, { force: true });

const wrangler = fileURLToPath(new URL("../node_modules/wrangler/bin/wrangler.js", import.meta.url));
const args = [wrangler, "d1", "export", "DB", "--remote", "-c", config, "--output", partial];
if (env) args.push("--env", env);

let run;
// Cloudflare's API now and then answers with a passing error (code 10013): try again.
for (let attempt = 1; attempt <= 3; attempt += 1) {
  run = spawnSync(process.execPath, args, { cwd: root, encoding: "utf8" });
  if (run.status === 0 || !/10013/.test(`${run.stdout}${run.stderr}`)) break;
}
if (run.status !== 0) {
  rmSync(partial, { force: true });
  // Wrangler's own messages carry no data; the ids it may print are masked.
  fail(`The export failed.\n${`${run.stdout}${run.stderr}`.replace(/[0-9a-f]{32}/g, "<id>")}`);
}

// A real export has the tables in it. An empty or half-written file is not kept.
const sql = readFileSync(partial, "utf8");
if (!sql.includes("CREATE TABLE") || !sql.includes("accounts")) {
  rmSync(partial, { force: true });
  fail("The export is not a database dump. No copy was kept.");
}
renameSync(partial, target);

// Only now, with the new copy safe, are the older ones removed.
const copies = copiesOf(prefix);
const old = copies.slice(0, Math.max(0, copies.length - KEEP));
for (const path of old) rmSync(path);

console.log(`Copy: ${target} (${Math.round(statSync(target).size / 1024)} KB)`);
console.log(`Kept ${copies.length - old.length}, removed ${old.length} older.`);
console.log("Check it with: npm run check-export (needs the note key in the environment).");
