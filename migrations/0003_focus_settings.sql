-- An account's Focus settings (spec 9.5). NULL while the default applies; the choices are checked
-- in code.
ALTER TABLE accounts ADD COLUMN focus_minutes INTEGER;
ALTER TABLE accounts ADD COLUMN focus_tasks INTEGER;
ALTER TABLE accounts ADD COLUMN focus_chars INTEGER;
