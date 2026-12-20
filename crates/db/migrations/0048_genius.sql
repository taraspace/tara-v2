-- Genius Mode: opt-in, per message. A reply sent with it may start helpers that work under a contract
-- (deadline, step limit) that the core enforces; a helper that breaks it is stopped and may be replaced.
-- Every column is new and defaulted, so the code before this migration keeps working.
ALTER TABLE core.turn ADD COLUMN genius boolean NOT NULL DEFAULT false;
ALTER TABLE core.turn ADD COLUMN deadline_at timestamptz;
ALTER TABLE core.turn ADD COLUMN max_steps integer;
ALTER TABLE core.turn ADD COLUMN budget_secs integer;
ALTER TABLE core.turn ADD COLUMN tries integer NOT NULL DEFAULT 0;
ALTER TABLE core.turn ADD COLUMN replaces uuid REFERENCES core.turn(id);
ALTER TABLE core.turn ADD COLUMN fired text;
ALTER TABLE core.turn ADD COLUMN task text;
CREATE INDEX turn_genius_deadline_idx ON core.turn (deadline_at) WHERE genius AND status IN ('queued', 'running', 'waiting') AND parent_id IS NOT NULL;
