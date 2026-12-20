-- Every picture the Images app makes, kept for abuse review. The picture itself is in the Spaces bucket under `key`
-- (never in this table); a member who never presses Save still has a row here. Staff read it; members do not.
CREATE TABLE core.image_audit (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id uuid NOT NULL,
    prompt     text NOT NULL,
    model      text NOT NULL,
    aspect     text NOT NULL,
    format     text NOT NULL,
    bytes      integer NOT NULL,
    sha256     text NOT NULL,
    key        text,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX image_audit_account_idx ON core.image_audit (account_id, created_at DESC);
ALTER TABLE core.image_audit ENABLE ROW LEVEL SECURITY;
