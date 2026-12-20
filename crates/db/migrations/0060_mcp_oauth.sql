-- OAuth sign-in for a member's own MCP server (the MCP authorization spec). The tokens live sealed in
-- `core.mcp_server.secret`; this table holds only a sign-in in progress (one-time `state`, ten minutes).
ALTER TABLE core.mcp_server DROP CONSTRAINT mcp_server_auth_kind_check;
ALTER TABLE core.mcp_server ADD CONSTRAINT mcp_server_auth_kind_check CHECK (auth_kind IN ('none', 'bearer', 'headers', 'oauth'));

CREATE TABLE core.mcp_oauth_flow (
    state text PRIMARY KEY,
    account_id uuid NOT NULL REFERENCES core.account(id),
    server_id uuid NOT NULL REFERENCES core.mcp_server(id) ON DELETE CASCADE,
    verifier text NOT NULL,
    client_id text NOT NULL,
    client_secret bytea,
    token_endpoint text NOT NULL,
    resource text NOT NULL,
    redirect_uri text NOT NULL,
    return_to text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE core.mcp_oauth_flow ENABLE ROW LEVEL SECURITY;
