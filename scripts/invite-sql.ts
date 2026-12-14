// scripts/invite-sql.ts
// The statements that make an invitation (spec 4.1). Apart from the script, so that the tests run
// them against a real database. `wrangler d1 execute` takes no parameters, so every value is checked
// before it goes into the text.

const EMAIL = /^[a-z0-9._+-]+@[a-z0-9.-]+$/;
const ID = /^[a-z0-9-]{1,36}$/;
const HASH = /^[0-9a-f]{64}$/;

export interface Invitation {
  /** The id of the account, if the address has none yet. */
  accountId: string;
  /** Lowercase, as `emailFrom` gives it. */
  email: string;
  codeHash: string;
  /** The default of the max_accounts setting. */
  maxAccounts: number;
}

/** The address as it is stored, or null when it is not one this script takes. */
export function emailFrom(input: string): string | null {
  const email = input.trim().toLowerCase();
  return email.length <= 254 && EMAIL.test(email) ? email : null;
}

/**
 * A new account for the address, or a new link for the one it has. The last statement returns a row
 * only if the link was stored: none means that max_accounts is reached.
 */
export function invitationSql({ accountId, email, codeHash, maxAccounts }: Invitation): string[] {
  if (emailFrom(email) !== email || !ID.test(accountId) || !HASH.test(codeHash) || !Number.isInteger(maxAccounts)) {
    throw new Error("not an invitation");
  }
  return [
    `INSERT INTO accounts (id, email)
     SELECT '${accountId}', '${email}'
      WHERE (SELECT COUNT(*) FROM accounts) <
            COALESCE((SELECT CAST(value AS INTEGER) FROM settings WHERE name = 'max_accounts'), ${maxAccounts})
     ON CONFLICT (email) DO NOTHING`,
    // One link an account: a new one replaces the old.
    `INSERT INTO invites (code_hash, account_id, expires_at)
     SELECT '${codeHash}', id, datetime('now', '+7 days') FROM accounts WHERE email = '${email}'
     ON CONFLICT (account_id) DO UPDATE
        SET code_hash = excluded.code_hash, expires_at = excluded.expires_at, created_at = datetime('now')`,
    `SELECT a.status FROM invites i JOIN accounts a ON a.id = i.account_id WHERE i.code_hash = '${codeHash}'`,
  ];
}
