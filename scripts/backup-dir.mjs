// scripts/backup-dir.mjs
// Where the weekly copies are (design 12.5), shared by export-backup.mjs and check-export.mjs.

import { readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const root = fileURLToPath(new URL("..", import.meta.url));

/** `weekly-backup/` in the project (git-ignored), or the folder named by BACKUP_DIR. */
export const backupDir = resolve(process.env.BACKUP_DIR || join(root, "weekly-backup"));

/** How a copy is named: the production database by date; another database has its name in front. */
export const COPY_NAME = /^([a-z0-9-]+)-(\d{4}-\d{2}-\d{2})\.sql$/;

/** The copies of one database in the folder, oldest first. */
export function copiesOf(prefix) {
  let names;
  try {
    names = readdirSync(backupDir);
  } catch {
    return [];
  }
  return names
    .filter((name) => COPY_NAME.exec(name)?.[1] === prefix)
    .sort()
    .map((name) => join(backupDir, name));
}
