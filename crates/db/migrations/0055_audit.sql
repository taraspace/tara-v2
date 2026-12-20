-- One row for every site audit started: counted against the daily limits (a member's by account, a signed-out
-- visitor's by a salted hash of the network address, never the address itself). Only a member's finished audit keeps
-- its result and link, so they can read it again; a visitor's row holds the site's host and score and nothing else.
CREATE TABLE core.audit_run (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id uuid,
    ip_hash    text,
    host       text NOT NULL,
    url        text,
    score      integer,
    result     jsonb,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_run_account_idx ON core.audit_run (account_id, created_at DESC) WHERE account_id IS NOT NULL;
CREATE INDEX audit_run_ip_idx ON core.audit_run (ip_hash, created_at DESC) WHERE ip_hash IS NOT NULL;
CREATE INDEX audit_run_day_idx ON core.audit_run (created_at DESC);
ALTER TABLE core.audit_run ENABLE ROW LEVEL SECURITY;
