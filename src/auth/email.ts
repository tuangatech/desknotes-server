// An email address as it is stored: lowercase, plain characters only. Used by the admin pages and,
// with no other imports, by scripts/invite-sql.ts.

const EMAIL = /^[a-z0-9._+-]+@[a-z0-9.-]+$/;

/** The address as it is stored, or null when it is not one the server takes. */
export function emailFrom(input: string): string | null {
  const email = input.trim().toLowerCase();
  return email.length <= 254 && EMAIL.test(email) ? email : null;
}
