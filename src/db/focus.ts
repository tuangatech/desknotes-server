// An account's Focus settings (spec 9.5).

import type { AccountId } from "../auth/account-id";
import { FOCUS_DEFAULTS, focusFrom, type FocusSettings } from "../notes/focus";

export interface FocusRow {
  minutes: number | null;
  chars: number | null;
}

/** A statement whose one row is what the account has chosen, to go in a batch. */
export function focusRow(db: D1Database, account: AccountId): D1PreparedStatement {
  return db
    .prepare("SELECT focus_minutes AS minutes, focus_chars AS chars FROM accounts WHERE id = ?1")
    .bind(account);
}

/** The settings in force for the account. */
export async function focusOf(db: D1Database, account: AccountId): Promise<FocusSettings> {
  return focusFrom((await focusRow(db, account).first<FocusRow>()) ?? {});
}

/**
 * Stores the settings and counts one write, in one statement: false when the day's writes are used
 * up. A value equal to the default is not stored.
 */
export async function setFocus(
  db: D1Database,
  account: AccountId,
  settings: FocusSettings,
  maxWrites: number,
): Promise<boolean> {
  const own = (name: keyof FocusSettings) => (settings[name] === FOCUS_DEFAULTS[name] ? null : settings[name]);
  const result = await db
    .prepare(
      `UPDATE accounts
          SET focus_minutes = ?2, focus_chars = ?3,
              writes_today = IIF(writes_day = date('now'), writes_today, 0) + 1, writes_day = date('now')
        WHERE id = ?1 AND IIF(writes_day = date('now'), writes_today, 0) < ?4`,
    )
    .bind(account, own("minutes"), own("chars"), maxWrites)
    .run();
  return result.meta.changes > 0;
}
