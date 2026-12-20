-- Tara Factory: users build private Orbit apps, use them, and publish versions for others.
-- Additive only (new tables; no existing table changes), blue-green safe.
CREATE TABLE core.factory_project (
    id text PRIMARY KEY CHECK (id ~ '^[a-z][a-z0-9]*(-[a-z0-9]+)*$' AND char_length(id) BETWEEN 2 AND 40),
    account_id uuid NOT NULL REFERENCES core.account(id),
    name text NOT NULL,
    description text NOT NULL DEFAULT '',
    keywords jsonb NOT NULL DEFAULT '[]'::jsonb,
    group_name text NOT NULL DEFAULT 'more',
    icon text NOT NULL DEFAULT 'Sparkles',
    capabilities jsonb NOT NULL DEFAULT '[]'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX factory_project_owner_idx ON core.factory_project (account_id, updated_at DESC);
ALTER TABLE core.factory_project ENABLE ROW LEVEL SECURITY;

CREATE TABLE core.factory_file (
    project_id text NOT NULL REFERENCES core.factory_project(id) ON DELETE CASCADE,
    path text NOT NULL CHECK (char_length(path) BETWEEN 1 AND 200),
    content text NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (project_id, path)
);
ALTER TABLE core.factory_file ENABLE ROW LEVEL SECURITY;

CREATE TABLE core.app (
    id text PRIMARY KEY CHECK (id ~ '^[a-z][a-z0-9]*(-[a-z0-9]+)*$' AND char_length(id) BETWEEN 2 AND 40),
    seller_id uuid NOT NULL REFERENCES core.account(id),
    status text NOT NULL DEFAULT 'published' CHECK (status IN ('draft', 'published', 'disabled')),
    visibility text NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'unlisted', 'public')),
    pricing jsonb NOT NULL DEFAULT '{"kind":"free"}'::jsonb,
    current_version integer NOT NULL DEFAULT 1 CHECK (current_version >= 1),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX app_status_idx ON core.app (status, updated_at DESC);
ALTER TABLE core.app ENABLE ROW LEVEL SECURITY;

CREATE TABLE core.app_version (
    app_id text NOT NULL REFERENCES core.app(id) ON DELETE CASCADE,
    version integer NOT NULL CHECK (version >= 1),
    manifest jsonb NOT NULL,
    actions jsonb NOT NULL,
    capabilities jsonb NOT NULL DEFAULT '[]'::jsonb,
    artifact_hash text NOT NULL CHECK (artifact_hash ~ '^sha256:[0-9a-f]{64}$'),
    bundle_key text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (app_id, version)
);
ALTER TABLE core.app_version ENABLE ROW LEVEL SECURITY;

CREATE TABLE core.app_install (
    app_id text NOT NULL REFERENCES core.app(id) ON DELETE CASCADE,
    account_id uuid NOT NULL REFERENCES core.account(id),
    capabilities jsonb NOT NULL DEFAULT '[]'::jsonb,
    version integer NOT NULL CHECK (version >= 1),
    enabled boolean NOT NULL DEFAULT true,
    consented_at timestamptz NOT NULL DEFAULT now(),
    disabled_at timestamptz,
    PRIMARY KEY (app_id, account_id)
);
CREATE INDEX app_install_account_idx ON core.app_install (account_id, enabled);
ALTER TABLE core.app_install ENABLE ROW LEVEL SECURITY;

-- Per-app, per-account scoped storage (the `storage` capability). Users never touch core.* tables directly.
CREATE TABLE core.app_storage (
    app_id text NOT NULL REFERENCES core.app(id) ON DELETE CASCADE,
    account_id uuid NOT NULL REFERENCES core.account(id),
    collection text NOT NULL CHECK (char_length(collection) BETWEEN 1 AND 80),
    key text NOT NULL CHECK (char_length(key) BETWEEN 1 AND 160),
    value jsonb NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (app_id, account_id, collection, key)
);
ALTER TABLE core.app_storage ENABLE ROW LEVEL SECURITY;
