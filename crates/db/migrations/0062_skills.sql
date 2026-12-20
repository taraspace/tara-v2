-- Skills: instructions a member installed from a public GitHub repository (the skills.sh ecosystem). Only the owner
-- reads or changes one. Nothing is deleted: a removed skill is archived.
CREATE TABLE core.skill (
    id uuid PRIMARY KEY,
    account_id uuid NOT NULL REFERENCES core.account(id),
    source text NOT NULL CHECK (char_length(source) BETWEEN 5 AND 300),
    name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
    description text NOT NULL CHECK (char_length(description) <= 1000),
    body text NOT NULL CHECK (char_length(body) <= 60000),
    hash text NOT NULL CHECK (char_length(hash) = 64),
    archived boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (account_id, source)
);
CREATE INDEX skill_owner_idx ON core.skill (account_id, archived, updated_at DESC);
ALTER TABLE core.skill ENABLE ROW LEVEL SECURITY;
