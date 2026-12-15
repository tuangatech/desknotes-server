// Who is an admin: the accounts whose address is in the ADMIN_EMAILS secret (spec 10).

export function isAdmin(env: object, email: string): boolean {
  const listed = (env as { ADMIN_EMAILS?: string }).ADMIN_EMAILS ?? "";
  return listed
    .toLowerCase()
    .split(/[\s,;]+/)
    .includes(email.toLowerCase());
}
