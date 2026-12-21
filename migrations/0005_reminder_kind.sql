-- A third kind of note, 'reminder' (spec 4.2). The old column has CHECK (kind IN ('note', 'focus')),
-- which SQLite cannot change. Rebuilding the table would delete every backup (backups cascade from
-- notes), so the column is replaced instead: add, copy, drop, rename. The kind is checked in code
-- from now on, so that a fourth kind needs no migration.
ALTER TABLE notes ADD COLUMN kind_new TEXT NOT NULL DEFAULT 'note';
UPDATE notes SET kind_new = kind;
ALTER TABLE notes DROP COLUMN kind;
ALTER TABLE notes RENAME COLUMN kind_new TO kind;
