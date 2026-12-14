// src/db/health.ts

/** Runs one trivial query, and throws if the database does not answer. */
export async function ping(db: D1Database): Promise<void> {
  await db.prepare("SELECT 1").first();
}
