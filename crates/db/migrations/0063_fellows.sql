-- Fellows: agents that run on a schedule. Each run is a normal chat turn in the fellow's own chat (same id as the
-- fellow), on the owner's credit. Only the owner reads or changes one. Nothing is deleted: a fellow is paused.
CREATE TABLE core.fellow (
    id uuid PRIMARY KEY,
    account_id uuid NOT NULL REFERENCES core.account(id),
    name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
    brief text NOT NULL CHECK (char_length(brief) BETWEEN 1 AND 4000),
    model text NOT NULL CHECK (char_length(model) BETWEEN 1 AND 120),
    schedule jsonb NOT NULL,
    enabled boolean NOT NULL DEFAULT true,
    paused_reason text CHECK (char_length(paused_reason) <= 200),
    -- When the next run is due; null once the schedule has finished or the fellow is paused.
    next_run_at timestamptz,
    -- Where a fixed-step schedule's grid starts.
    anchor timestamptz NOT NULL DEFAULT now(),
    runs integer NOT NULL DEFAULT 0,
    max_per_day integer NOT NULL DEFAULT 24 CHECK (max_per_day BETWEEN 1 AND 500),
    day date NOT NULL DEFAULT (now() AT TIME ZONE 'UTC')::date,
    day_runs integer NOT NULL DEFAULT 0,
    failures integer NOT NULL DEFAULT 0,
    last_turn uuid,
    last_run_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX fellow_owner_idx ON core.fellow (account_id, created_at DESC);
CREATE INDEX fellow_due_idx ON core.fellow (next_run_at) WHERE enabled AND next_run_at IS NOT NULL;
ALTER TABLE core.fellow ENABLE ROW LEVEL SECURITY;
