-- Internet traffic of a server in the calendar month `traffic_month` (UTC), as the provider counts it, in bytes.
-- `traffic_extra` is what was sent over the month's allowance, and `traffic_charged` what was paid for it (1000 = $1).
ALTER TABLE core.server ADD COLUMN traffic_month date;
ALTER TABLE core.server ADD COLUMN traffic_in bigint NOT NULL DEFAULT 0 CHECK (traffic_in >= 0);
ALTER TABLE core.server ADD COLUMN traffic_out bigint NOT NULL DEFAULT 0 CHECK (traffic_out >= 0);
ALTER TABLE core.server ADD COLUMN traffic_limit bigint CHECK (traffic_limit >= 0);
ALTER TABLE core.server ADD COLUMN traffic_extra bigint NOT NULL DEFAULT 0 CHECK (traffic_extra >= 0);
ALTER TABLE core.server ADD COLUMN traffic_charged bigint NOT NULL DEFAULT 0 CHECK (traffic_charged >= 0);
-- When it was last read from the provider.
ALTER TABLE core.server ADD COLUMN traffic_at timestamptz;
