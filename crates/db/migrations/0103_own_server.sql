-- A server of the person's own, rented elsewhere, that Tara may work on. It costs nothing here and is never touched at a provider.
ALTER TABLE core.server ADD COLUMN own boolean NOT NULL DEFAULT false;
ALTER TABLE core.server ADD COLUMN ssh_port integer NOT NULL DEFAULT 22 CHECK (ssh_port BETWEEN 1 AND 65535);
-- The public half of Tara's key, to show until it is on the server; and when she first got in with it.
ALTER TABLE core.server ADD COLUMN tara_key text CHECK (char_length(tara_key) <= 2000);
ALTER TABLE core.server ADD COLUMN connected_at timestamptz;
ALTER TABLE core.server DROP CONSTRAINT server_price_check;
ALTER TABLE core.server ADD CONSTRAINT server_price_check CHECK (price > 0 OR (own AND price = 0));
CREATE UNIQUE INDEX server_own_idx ON core.server (account_id, public_ip, ssh_port, ssh_user) WHERE own AND status <> 'deleted';
