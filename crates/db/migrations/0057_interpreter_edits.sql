-- Interpreter: a piece can be corrected (the earlier version is kept once, so one undo) and taken out of view.
-- Both columns are new and only read by new code, so the code before this migration still works.
ALTER TABLE core.interp_piece ADD COLUMN before jsonb;
ALTER TABLE core.interp_piece ADD COLUMN hidden boolean NOT NULL DEFAULT false;
