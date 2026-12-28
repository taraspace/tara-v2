-- The models and makers a person hides from their model picker, the same on every device.
CREATE TABLE core.hidden_model (
    account_id uuid PRIMARY KEY REFERENCES core.account(id),
    hidden jsonb NOT NULL CHECK (jsonb_typeof(hidden) = 'object' AND pg_column_size(hidden) <= 65536),
    updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE core.hidden_model ENABLE ROW LEVEL SECURITY;
