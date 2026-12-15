// scripts/check-export.mjs
// Proves that a copy from export-backup.mjs can be read with the note key (design 12.5).
// It loads the copy into a database in memory, so nothing is written to disk, and decrypts every
// note and every backup. It prints counts only: never a title, a text or an address.
//
//   $env:NOTE_KEY_1 = "<from the password manager>"       (PowerShell; NOTE_KEY_2 … too, if there are more)
//   npm run check-export                                   the newest production copy
//   npm run check-export -- path/to/copy.sql
//   npm run check-export -- --env staging

import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { parseArgs } from "node:util";
import { copiesOf } from "./backup-dir.mjs";
import { decryptStored, keysFrom } from "./note-decrypt.ts";

function fail(message) {
  console.error(message);
  process.exit(1);
}

const { values, positionals } = parseArgs({ options: { env: { type: "string" } }, allowPositionals: true });
if (values.env !== undefined && !/^[a-z]+$/.test(values.env)) fail("--env takes a name such as staging.");

const prefix = values.env ? `desknotes-${values.env}` : "desknotes";
const path = positionals[0] ?? copiesOf(prefix).at(-1);
if (!path) fail("No copy found. Run npm run export-backup first, or give the path of one.");

const keys = await keysFrom(process.env).catch((error) => fail(error.message));
if (keys.byNumber.size === 0) fail("No note key in the environment: set NOTE_KEY_1 (and the others, if there are more).");

// The dump is plain SQL. Its text is only ever passed to the database, never printed.
const db = new DatabaseSync(":memory:");
try {
  db.exec(readFileSync(path, "utf8"));
} catch (error) {
  fail(`The copy does not load: ${error.message}`);
}

/** Decrypts the text and the title of every row; returns how many were read and why others were not. */
async function readAll(table, uidColumn) {
  const rows = db.prepare(`SELECT account_id, ${uidColumn} AS uid, content, title FROM ${table}`).all();
  let read = 0;
  let empty = 0;
  const problems = new Map();
  for (const row of rows) {
    if (row.content === "") {
      empty += 1;
      continue;
    }
    try {
      await decryptStored(keys, row.account_id, row.uid, "text", row.content);
      await decryptStored(keys, row.account_id, row.uid, "title", row.title);
      read += 1;
    } catch (error) {
      // The messages are fixed texts ("NOTE_KEY_2 is not set", "The operation failed …"): no data in them.
      const why = error instanceof Error ? error.message : "unknown";
      problems.set(why, (problems.get(why) ?? 0) + 1);
    }
  }
  return { table, rows: rows.length, read, empty, problems };
}

const accounts = db.prepare("SELECT COUNT(*) AS n FROM accounts").get().n;
const results = [await readAll("notes", "uid"), await readAll("backups", "note_uid")];

console.log(`Copy: ${path}`);
console.log(`Keys in the environment: ${[...keys.byNumber.keys()].sort((a, b) => a - b).join(", ")}`);
console.log(`Accounts: ${accounts}`);
let bad = 0;
for (const { table, rows, read, empty, problems } of results) {
  console.log(`${table}: ${rows} rows, ${read} read with the key, ${empty} empty, ${rows - read - empty} not readable`);
  for (const [why, count] of problems) console.log(`  ${count} x ${why}`);
  bad += rows - read - empty;
}

const total = results.reduce((sum, result) => sum + result.read, 0);
if (bad > 0) fail("Some rows could not be read with these keys. The copy or the key is wrong.");
if (total === 0) fail("The copy holds no note text, so it proves nothing about the key.");
console.log("OK: the key opens what was exported.");
