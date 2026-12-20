-- MCP servers a member adds themselves (bring your own): a web address, how to reach it and how to sign in.
-- `secret` is sealed JSON (the headers to send, a bearer token among them); it is never returned.
CREATE TABLE core.mcp_server (
    id uuid PRIMARY KEY,
    account_id uuid NOT NULL REFERENCES core.account(id),
    name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
    url text NOT NULL CHECK (char_length(url) <= 500),
    transport text NOT NULL DEFAULT 'auto' CHECK (transport IN ('auto', 'http', 'sse')),
    auth_kind text NOT NULL DEFAULT 'none' CHECK (auth_kind IN ('none', 'bearer', 'headers')),
    header_names text[] NOT NULL DEFAULT '{}',
    secret bytea,
    enabled boolean NOT NULL DEFAULT true,
    trust_read_only boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (account_id, name)
);
ALTER TABLE core.mcp_server ENABLE ROW LEVEL SECURITY;
