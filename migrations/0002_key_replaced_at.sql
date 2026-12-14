-- When the account key was last replaced by a one-time link: the account page shows it (design 8.6).
ALTER TABLE accounts ADD COLUMN key_replaced_at TEXT;
