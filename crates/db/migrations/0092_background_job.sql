-- A tool call that goes on after the reply moved on. The core copy that runs it keeps the lease; another takes it over
-- when that copy is gone. Its end starts a new reply in the same chat (`wake_turn`). Only adds a table, so the code
-- before this one works as it did.
CREATE TABLE core.background_job (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id uuid NOT NULL REFERENCES core.account(id),
    chat_id uuid NOT NULL REFERENCES core.chat(id),
    turn_id uuid NOT NULL REFERENCES core.turn(id),
    call_id text NOT NULL,
    tool text NOT NULL,
    -- As the model wrote them: a stored secret is still only its name here.
    arguments jsonb NOT NULL DEFAULT '{}',
    -- `asked`: the person wants it moved, and the worker running the call has not done so yet.
    status text NOT NULL DEFAULT 'asked' CHECK (status IN ('asked', 'running', 'done', 'failed', 'stopped', 'interrupted')),
    -- How many jobs in a row began in a reply that a job itself started, with no word from the person between.
    chain integer NOT NULL DEFAULT 0,
    epoch integer NOT NULL DEFAULT 1,
    lease_until timestamptz,
    stop_requested boolean NOT NULL DEFAULT false,
    result jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    ended_at timestamptz,
    -- Its result was handed to Tara, or nobody needs it to be.
    woken boolean NOT NULL DEFAULT false,
    wake_turn uuid REFERENCES core.turn(id),
    seen_at timestamptz,
    UNIQUE (turn_id, call_id)
);
CREATE INDEX background_job_running_idx ON core.background_job (lease_until) WHERE status = 'running';
CREATE INDEX background_job_ended_idx ON core.background_job (ended_at) WHERE NOT woken AND status IN ('done', 'failed', 'interrupted');
CREATE INDEX background_job_account_idx ON core.background_job (account_id, created_at DESC);
CREATE INDEX background_job_chat_idx ON core.background_job (chat_id);
CREATE INDEX background_job_wake_idx ON core.background_job (wake_turn) WHERE wake_turn IS NOT NULL;
ALTER TABLE core.background_job ENABLE ROW LEVEL SECURITY;
