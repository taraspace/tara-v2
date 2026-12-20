-- Tara Deployment: open-source apps deployed in one click onto a member's own Server (core.server).
-- A project groups deployments on one server. The secrets of a deployment live in the member's vault
-- (core.secret, named DEP_{8 hex of the deployment id}_{NAME}), never here.
CREATE TABLE core.deploy_project (
    id uuid PRIMARY KEY,
    account_id uuid NOT NULL REFERENCES core.account(id),
    server_id uuid NOT NULL REFERENCES core.server(id),
    name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
    created_at timestamptz NOT NULL DEFAULT now(),
    archived_at timestamptz
);
ALTER TABLE core.deploy_project ENABLE ROW LEVEL SECURITY;
CREATE INDEX deploy_project_account ON core.deploy_project (account_id) WHERE archived_at IS NULL;

CREATE TABLE core.deployment (
    id uuid PRIMARY KEY,
    account_id uuid NOT NULL REFERENCES core.account(id),
    project_id uuid NOT NULL REFERENCES core.deploy_project(id),
    app text NOT NULL,
    name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
    slug text NOT NULL UNIQUE,
    domain text CHECK (domain IS NULL OR char_length(domain) <= 253),
    status text NOT NULL DEFAULT 'queued'
        CHECK (status IN ('waiting', 'queued', 'deploying', 'running', 'failed', 'removing', 'removed')),
    error text,
    log text NOT NULL DEFAULT '',
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE core.deployment ENABLE ROW LEVEL SECURITY;
CREATE INDEX deployment_project ON core.deployment (project_id);
CREATE UNIQUE INDEX deployment_domain ON core.deployment (lower(domain)) WHERE domain IS NOT NULL AND status <> 'removed';
