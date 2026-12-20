-- NOT applied by `tara-core migrate` yet: kept beside app-kit so the platform schema can be reviewed and\n-- applied deliberately when the registry runtime ships (do not add this to crates/db/migrations until then).\n-- User-built Orbit apps as marketplace listings. One contract covers actions, data feeds and screens; the core
-- reads published versions at runtime instead of a compile-time list. Additive and blue-green safe.
CREATE TABLE core.app (
    id text PRIMARY KEY CHECK (id ~ '^[a-z][a-z0-9]*(-[a-z0-9]+)*$' AND char_length(id) BETWEEN 2 AND 40),
    -- The seller (a person or an organization account) who owns the listing and earns from it.
    seller_id uuid NOT NULL REFERENCES core.account(id),
    -- Listing status. `disabled` is the staff kill switch; old versions stay in core.app_version.
    status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'reviewed', 'published', 'disabled')),
    -- private: only the author can see/use it. unlisted: link only. public: listed in Explore/search.
    visibility text NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'unlisted', 'public')),
    -- {"kind":"free"} | {"kind":"one_time","price":N} | {"kind":"subscription","price":N,"days":D}
    -- | {"kind":"per_action","action":"name","price":N}. Money is whole units (1,000 = $1).
    pricing jsonb NOT NULL DEFAULT '{"kind":"free"}'::jsonb,
    current_version integer CHECK (current_version IS NULL OR current_version >= 1),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX app_status_idx ON core.app (status, updated_at DESC);
CREATE INDEX app_seller_idx ON core.app (seller_id, updated_at DESC);
ALTER TABLE core.app ENABLE ROW LEVEL SECURITY;

-- One immutable published version of a listing: the compiled artifact plus where it lives.
CREATE TABLE core.app_version (
    app_id text NOT NULL REFERENCES core.app(id) ON DELETE CASCADE,
    version integer NOT NULL CHECK (version >= 1),
    manifest jsonb NOT NULL,
    actions jsonb NOT NULL,
    capabilities jsonb NOT NULL DEFAULT '[]'::jsonb,
    artifact_hash text NOT NULL CHECK (artifact_hash ~ '^sha256:[0-9a-f]{64}$'),
    -- tara: Tara serves the UI and runs the bundle on its app runner. endpoint: Tara still serves the UI,
    -- while the seller hosts the action handler at a validated https endpoint.
    hosting text NOT NULL DEFAULT 'tara' CHECK (hosting IN ('tara', 'endpoint')),
    -- Where the version lives in Tara storage: apps/{id}/{version}/ (server bundle + UI assets).
    bundle_key text,
    endpoint text,
    -- Sealed per-app signing secret for endpoint hosting (shown once to the seller, never returned again).
    secret_ref text,
    -- Review state of this version. Only versions whose app is published are offered.
    review_status text NOT NULL DEFAULT 'draft' CHECK (review_status IN ('draft', 'reviewed', 'rejected')),
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (app_id, version),
    CHECK (hosting <> 'endpoint' OR endpoint IS NOT NULL)
);
CREATE INDEX app_version_review_idx ON core.app_version (review_status, created_at DESC);
ALTER TABLE core.app_version ENABLE ROW LEVEL SECURITY;

-- A person's consent to use a listing with the listed capabilities. Turning it off revokes access.
CREATE TABLE core.app_install (
    app_id text NOT NULL REFERENCES core.app(id) ON DELETE CASCADE,
    account_id uuid NOT NULL REFERENCES core.account(id),
    -- The capability list the person consented to (must match the version they installed).
    capabilities jsonb NOT NULL DEFAULT '[]'::jsonb,
    version integer NOT NULL CHECK (version >= 1),
    enabled boolean NOT NULL DEFAULT true,
    consented_at timestamptz NOT NULL DEFAULT now(),
    disabled_at timestamptz,
    PRIMARY KEY (app_id, account_id)
);
CREATE INDEX app_install_account_idx ON core.app_install (account_id, enabled);
ALTER TABLE core.app_install ENABLE ROW LEVEL SECURITY;
