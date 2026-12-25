-- What a person or their company looks like, for Tara to design with: a kit (colours, fonts, what to keep to) and the
-- pictures in it. The files are in the person's own private Space; this says what each one is.
CREATE TABLE core.design_kit (
    id uuid PRIMARY KEY,
    account_id uuid NOT NULL REFERENCES core.account(id),
    name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
    colors text[] NOT NULL DEFAULT '{}',
    fonts text[] NOT NULL DEFAULT '{}',
    notes text NOT NULL DEFAULT '' CHECK (char_length(notes) <= 2000),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX design_kit_name_idx ON core.design_kit (account_id, lower(name));
ALTER TABLE core.design_kit ENABLE ROW LEVEL SECURITY;

CREATE TABLE core.design_asset (
    id uuid PRIMARY KEY,
    kit_id uuid NOT NULL REFERENCES core.design_kit(id) ON DELETE CASCADE,
    file_id uuid NOT NULL REFERENCES core.space_file(id) ON DELETE CASCADE,
    name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
    kind text NOT NULL CHECK (kind IN ('logo', 'photo', 'product', 'person', 'background', 'icon', 'other')),
    about text NOT NULL DEFAULT '' CHECK (char_length(about) <= 300),
    width integer NOT NULL,
    height integer NOT NULL,
    see_through boolean NOT NULL,
    colors text[] NOT NULL DEFAULT '{}',
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX design_asset_kit_idx ON core.design_asset (kit_id, created_at);
CREATE INDEX design_asset_file_idx ON core.design_asset (file_id);
ALTER TABLE core.design_asset ENABLE ROW LEVEL SECURITY;
