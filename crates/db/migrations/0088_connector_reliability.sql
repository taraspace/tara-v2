-- Sign-ins to outside services that hold up: each is tied to the browser that started it, renewed by one caller at a
-- time with the client it was made with, and marked when the service has ended it. Every column is optional or has a
-- default, so the code before this keeps working.

-- A hash of the cookie of the browser that started the sign-in; only that browser may finish it.
ALTER TABLE core.connector_flow ADD COLUMN browser text;
ALTER TABLE core.mcp_oauth_flow ADD COLUMN browser text;

-- The client and address a sign-in was started with, used again to finish it.
ALTER TABLE core.connector_flow ADD COLUMN client_id text;
ALTER TABLE core.connector_flow ADD COLUMN client_secret bytea;
ALTER TABLE core.connector_flow ADD COLUMN token_endpoint text;
ALTER TABLE core.connector_flow ADD COLUMN resource text;

-- The same, kept with the tokens: a refresh token only works for the client it was given to.
ALTER TABLE core.connector_token ADD COLUMN client_id text;
ALTER TABLE core.connector_token ADD COLUMN client_secret bytea;
ALTER TABLE core.connector_token ADD COLUMN token_endpoint text;
ALTER TABLE core.connector_token ADD COLUMN resource text;
-- The service ended this sign-in; the member has to sign in again.
ALTER TABLE core.connector_token ADD COLUMN ended boolean NOT NULL DEFAULT false;
-- Held by the one caller renewing the tokens. It runs out by itself if that caller dies.
ALTER TABLE core.connector_token ADD COLUMN renewing_until timestamptz;
ALTER TABLE core.mcp_server ADD COLUMN renewing_until timestamptz;

-- `client_secret` was kept as plain text; new ones are sealed here.
ALTER TABLE core.connector_client ADD COLUMN sealed_secret bytea;
ALTER TABLE core.connector_client ADD COLUMN expires_at timestamptz;
