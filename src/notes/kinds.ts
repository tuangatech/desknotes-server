// src/notes/kinds.ts
// The kinds of note (spec 4.2). Checked in code, not by the database, so that another kind needs no
// migration. No imports from the server, so that the pages can use it too.

export const KINDS = ["note", "focus", "reminder"] as const;
export type Kind = (typeof KINDS)[number];
