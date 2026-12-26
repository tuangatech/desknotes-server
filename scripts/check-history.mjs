// scripts/check-history.mjs
// Looks through every line ever committed, on every branch, for an id or a secret that must not be public
// (spec 18.2, design 8.8). It prints counts only, never a match. Run it before the repository goes private
// or a release is tagged: `npm run check-history`. It needs wrangler.local.jsonc, which holds the real ids.

import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

const HEX_ID = /\b[0-9a-f]{32}\b/g;
const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/g;

// The real account and database ids: every one in the git-ignored file.
const local = ["wrangler.local.jsonc", "ping/wrangler.local.jsonc"]
  .filter((file) => existsSync(file))
  .map((file) => readFileSync(file, "utf8"))
  .join("\n");
const ids = [...new Set([...local.matchAll(HEX_ID), ...local.matchAll(UUID)].map((match) => match[0]))];
if (ids.length === 0) console.error("No ids found in wrangler.local.jsonc: the check for them is skipped.");

const patterns = {
  "the real ids of wrangler.local.jsonc": ids.length ? new RegExp(ids.join("|")) : null,
  "any 32-character hex string (an account or database id)": /\b[0-9a-f]{32}\b/,
  "a computer token (dn_ and 43 characters)": /\bdn_[A-Za-z0-9_-]{43}\b/,
  "NOTE_KEY_n or SESSION_SECRET set to a 43-character value": /(NOTE_KEY_\d+|SESSION_SECRET)\s*[=:]\s*["']?[A-Za-z0-9_-]{43}/,
  "a private key block": /BEGIN [A-Z ]*PRIVATE KEY/,
  "a Cloudflare API token set to a value": /CLOUDFLARE_API_TOKEN\s*[=:]\s*["']?\S{20,}/i,
  "a file called .dev.vars or wrangler.local.jsonc": /^(\+\+\+|---) [ab]\/(ping\/)?(\.dev\.vars|wrangler\.local\.jsonc)$/,
};

const found = Object.fromEntries(Object.keys(patterns).map((name) => [name, 0]));
let commits = 0;
let rest = "";
const git = spawn("git", ["log", "--all", "-p", "--no-color"], { stdio: ["ignore", "pipe", "inherit"] });
git.stdout.setEncoding("utf8");
git.stdout.on("data", (chunk) => {
  const lines = (rest + chunk).split("\n");
  rest = lines.pop() ?? "";
  for (const line of lines) {
    if (line.startsWith("commit ")) commits += 1;
    // Only lines a commit added or removed.
    if (!/^[+-]/.test(line)) continue;
    for (const [name, pattern] of Object.entries(patterns)) if (pattern?.test(line)) found[name] += 1;
  }
});
git.on("close", () => {
  console.log(`Commits looked at: ${commits}`);
  let bad = 0;
  for (const [name, count] of Object.entries(found)) {
    console.log(`${count === 0 ? "none" : String(count).padStart(4)}  ${name}`);
    bad += count;
  }
  if (bad > 0) {
    console.error("Something that should not be public is in the history. Do not make it public.");
    process.exit(1);
  }
  console.log("OK: nothing found.");
});
