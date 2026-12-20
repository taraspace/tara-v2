-- A fellow does many tasks, each with its own schedule, all in its one chat. The fellow keeps who it is (`brief`),
-- its daily cap and its failure count; a task is one thing to do and when. The old `schedule`, `next_run_at` and
-- `anchor` columns on core.fellow are no longer read (they go in a later release); the code before this one
-- still reads `schedule`, so new fellows write JSON null there.
CREATE TABLE core.fellow_task (
    id uuid PRIMARY KEY,
    fellow_id uuid NOT NULL REFERENCES core.fellow(id),
    account_id uuid NOT NULL REFERENCES core.account(id),
    brief text NOT NULL CHECK (char_length(brief) BETWEEN 1 AND 4000),
    schedule jsonb NOT NULL,
    enabled boolean NOT NULL DEFAULT true,
    paused_reason text CHECK (char_length(paused_reason) <= 200),
    next_run_at timestamptz,
    anchor timestamptz NOT NULL DEFAULT now(),
    runs integer NOT NULL DEFAULT 0,
    last_run_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX fellow_task_fellow_idx ON core.fellow_task (fellow_id, created_at);
CREATE INDEX fellow_task_due_idx ON core.fellow_task (next_run_at) WHERE enabled AND next_run_at IS NOT NULL;
ALTER TABLE core.fellow_task ENABLE ROW LEVEL SECURITY;

-- Each fellow made so far had one schedule; it becomes its first task (a paused fellow's task stays on, the fellow's pause holds it), and the old clock stops so no run happens twice.
INSERT INTO core.fellow_task (id, fellow_id, account_id, brief, schedule, enabled, paused_reason, next_run_at, anchor, runs, last_run_at, created_at)
SELECT gen_random_uuid(), id, account_id, brief, schedule, paused_reason IS DISTINCT FROM 'Finished its schedule', CASE WHEN paused_reason = 'Finished its schedule' THEN paused_reason END, next_run_at, anchor, runs, last_run_at, created_at
FROM core.fellow WHERE schedule <> 'null'::jsonb;
UPDATE core.fellow SET next_run_at = NULL WHERE next_run_at IS NOT NULL;
