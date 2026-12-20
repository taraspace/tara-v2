-- A key made for one sandbox: it carries the sandbox's id, a most it may spend, and what it has spent or has held.
-- Old code ignores the columns, so this works with the code before it.
ALTER TABLE core.api_key
    ADD COLUMN spend_cap bigint CHECK (spend_cap IS NULL OR spend_cap > 0),
    ADD COLUMN spent bigint NOT NULL DEFAULT 0,
    ADD COLUMN sandbox_id uuid;
CREATE INDEX api_key_sandbox_idx ON core.api_key (sandbox_id) WHERE sandbox_id IS NOT NULL;
