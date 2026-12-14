// src/db/invites.ts
// Using a one-time link (design 4.3). Links are made by scripts/invite.mjs, and later by an admin.

/**
 * Accepts the invitation with this code hash and stores the new key, in one transaction, so a link
 * works once even for two requests together. A link for an account that has a key already replaces
 * it and leaves the state as it is. Null when the link was used, replaced or expired.
 */
export async function acceptInvite(
  db: D1Database,
  codeHash: string,
  keyHash: string,
): Promise<{ id: string; session_version: number } | null> {
  const LIVE = "FROM invites WHERE code_hash = ?1 AND expires_at > datetime('now')";
  const [account] = await db.batch<{ id: string; session_version: number }>([
    db
      .prepare(
        `UPDATE accounts
            SET status = IIF(status = 'invited', 'active', status),
                key_replaced_at = IIF(key_hash IS NULL, key_replaced_at, datetime('now')),
                key_hash = ?2,
                session_version = session_version + 1,
                terms_accepted_at = COALESCE(terms_accepted_at, datetime('now'))
          WHERE id = (SELECT account_id ${LIVE})
         RETURNING id, session_version`,
      )
      .bind(codeHash, keyHash),
    db
      .prepare(`INSERT INTO notes (account_id, uid) SELECT account_id, 'main' ${LIVE} ON CONFLICT (account_id, uid) DO NOTHING`)
      .bind(codeHash),
    db.prepare(`DELETE ${LIVE}`).bind(codeHash),
  ]);
  return account!.results[0] ?? null;
}
