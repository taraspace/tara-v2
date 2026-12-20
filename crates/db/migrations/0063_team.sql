-- TaraTeam: a member's proactive agents and the jobs that run them (crates/team). An agent has one trigger; each fire
-- is one job row, unique on (agent_id, key), and a job's id is the id of the chat turn it starts. Only the owner
-- reads or changes an agent. A removed agent keeps `deleted_at`; a finished job is kept 90 days (`Team::prune`), its
-- reply stays in the agent's chat.
CREATE TABLE core.team_agent (
    id uuid PRIMARY KEY,
    account_id uuid NOT NULL REFERENCES core.account(id),
    -- The chat every run of this agent is a turn in; made by the first run.
    chat_id uuid NOT NULL UNIQUE,
    name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
    brief text NOT NULL CHECK (char_length(brief) BETWEEN 1 AND 8000),
    model text NOT NULL CHECK (char_length(model) BETWEEN 1 AND 100),
    trigger_kind text NOT NULL CHECK (trigger_kind IN ('cron', 'every', 'once', 'event')),
    cron text CHECK (char_length(cron) <= 100),
    zone text NOT NULL DEFAULT 'UTC' CHECK (char_length(zone) <= 64),
    every_secs integer CHECK (every_secs BETWEEN 900 AND 2592000),
    once_at timestamptz,
    topic text CHECK (char_length(topic) <= 64),
    enabled boolean NOT NULL DEFAULT true,
    paused_reason text CHECK (char_length(paused_reason) <= 200),
    -- When the planner next queues a job; NULL for event agents, and when off.
    next_fire_at timestamptz,
    -- Failed runs in a row; 3 pause the agent.
    failures integer NOT NULL DEFAULT 0,
    once_key text CHECK (char_length(once_key) <= 200),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    deleted_at timestamptz,
    UNIQUE (account_id, once_key),
    CHECK ((trigger_kind = 'cron') = (cron IS NOT NULL)),
    CHECK ((trigger_kind = 'every') = (every_secs IS NOT NULL)),
    CHECK ((trigger_kind = 'event') = (topic IS NOT NULL))
);
CREATE INDEX team_agent_owner_idx ON core.team_agent (account_id, created_at) WHERE deleted_at IS NULL;
CREATE INDEX team_agent_due_idx ON core.team_agent (next_fire_at) WHERE enabled AND deleted_at IS NULL AND next_fire_at IS NOT NULL;
CREATE INDEX team_agent_topic_idx ON core.team_agent (account_id, topic) WHERE trigger_kind = 'event' AND deleted_at IS NULL;
ALTER TABLE core.team_agent ENABLE ROW LEVEL SECURITY;

CREATE TABLE core.team_job (
    -- Also the id of the chat turn the job starts, so a second start makes no second reply.
    id uuid PRIMARY KEY,
    agent_id uuid NOT NULL REFERENCES core.team_agent(id),
    account_id uuid NOT NULL REFERENCES core.account(id),
    -- `cron:<due>`, `every:<due>`, `once:<due>`, `event:<key>` or `manual:<key>`.
    key text NOT NULL CHECK (char_length(key) BETWEEN 1 AND 240),
    status text NOT NULL CHECK (status IN ('queued', 'leased', 'started', 'done', 'failed', 'skipped')),
    reason text CHECK (char_length(reason) <= 500),
    -- What happened, for an event run: written by the core from ids, never someone's words.
    detail text CHECK (char_length(detail) <= 500),
    due_at timestamptz NOT NULL,
    not_before timestamptz NOT NULL DEFAULT now(),
    attempts integer NOT NULL DEFAULT 0,
    epoch bigint NOT NULL DEFAULT 0,
    lease_until timestamptz,
    claimed_at timestamptz,
    started_at timestamptz,
    checked_at timestamptz,
    finished_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (agent_id, key)
);
CREATE INDEX team_job_ready_idx ON core.team_job (not_before) WHERE status IN ('queued', 'leased');
CREATE INDEX team_job_started_idx ON core.team_job (checked_at NULLS FIRST) WHERE status = 'started';
CREATE INDEX team_job_agent_idx ON core.team_job (agent_id, created_at DESC);
CREATE INDEX team_job_account_idx ON core.team_job (account_id) WHERE status IN ('leased', 'started');
CREATE INDEX team_job_finished_idx ON core.team_job (finished_at) WHERE status IN ('done', 'failed', 'skipped');
ALTER TABLE core.team_job ENABLE ROW LEVEL SECURITY;
