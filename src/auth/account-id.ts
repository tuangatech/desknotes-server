// src/auth/account-id.ts
// The id of the account a credential belongs to. Everything in db/ that touches notes or backups
// takes one, so a string from a path, header or body does not compile there (design 8.4).

declare const brand: unique symbol;

export type AccountId = string & { readonly [brand]: true };

/** For the sign-in code only: `id` must come from a credential that was checked. */
export function accountIdFromCredential(id: string): AccountId {
  return id as AccountId;
}
