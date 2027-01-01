-- SSH public keys a person keeps, to put on the servers they make. Public halves only.
CREATE TABLE core.ssh_key (
    id uuid PRIMARY KEY,
    account_id uuid NOT NULL REFERENCES core.account(id),
    name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
    public_key text NOT NULL CHECK (char_length(public_key) <= 2000),
    fingerprint text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (account_id, fingerprint)
);
ALTER TABLE core.ssh_key ENABLE ROW LEVEL SECURITY;
