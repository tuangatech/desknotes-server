// src/db/time.ts
// Times are stored as UTC text, YYYY-MM-DD HH:MM:SS (spec 5).

/** The moment a stored time names. */
export function fromSql(time: string): Date {
  return new Date(`${time.replace(" ", "T")}Z`);
}
