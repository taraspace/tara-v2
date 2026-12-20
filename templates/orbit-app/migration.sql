-- Example app: one table owned by one account. Every table in core enables row level security, and a migration
-- must work with the code before it (deploys are blue-green): add columns and tables, never rename or drop in the
-- same release. Keep names in the core schema.
CREATE TABLE core.example_item (
    id uuid PRIMARY KEY,
    account_id uuid NOT NULL REFERENCES core.account(id),
    title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 80),
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX example_item_owner_idx ON core.example_item (account_id, created_at DESC);
ALTER TABLE core.example_item ENABLE ROW LEVEL SECURITY;
