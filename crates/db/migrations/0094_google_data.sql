-- Accounts whose Google data Tara has read or changed through a connector. We told Google that this data never reaches an
-- AI model that trains on it, and it stays in chats, summaries and notes after a disconnect, so a row is never removed.
CREATE TABLE core.google_data (
    account_id uuid PRIMARY KEY REFERENCES core.account(id),
    since timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE core.google_data ENABLE ROW LEVEL SECURITY;
-- Everyone connected before this. The code before it does not read the table.
INSERT INTO core.google_data (account_id)
SELECT DISTINCT account_id FROM core.connector_token WHERE connector = 'colab' OR connector LIKE 'google-%'
ON CONFLICT DO NOTHING;
