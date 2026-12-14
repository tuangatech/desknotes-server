// src/db/settings.ts
// The settings in force, kept in the Worker's memory for a minute (design 4.1). They are the same
// for every account.

import { resolveSettings, type Settings } from "../settings";

const KEEP_MS = 60_000;

let kept: { at: number; settings: Settings } | undefined;

/** The settings in force. */
export async function loadSettings(db: D1Database): Promise<Settings> {
  if (kept && Date.now() - kept.at < KEEP_MS) return kept.settings;
  const { results } = await db.prepare("SELECT name, value FROM settings").all<{ name: string; value: string }>();
  kept = { at: Date.now(), settings: resolveSettings(results) };
  return kept.settings;
}

/** Makes the next call read them again. */
export function forgetSettings(): void {
  kept = undefined;
}
