-- Servers are paid by the hour, as the provider bills them, and never more than `price` in a calendar month (UTC).
-- `expires_at` is now the time paid until; `terms_paid` and `auto_renew` are no longer used (dropped in a later release).
ALTER TABLE core.server ADD COLUMN hours_paid bigint NOT NULL DEFAULT 0 CHECK (hours_paid >= 0);
-- The month `month_hours` and `month_charged` count.
ALTER TABLE core.server ADD COLUMN bill_month date;
ALTER TABLE core.server ADD COLUMN month_hours bigint NOT NULL DEFAULT 0 CHECK (month_hours >= 0);
ALTER TABLE core.server ADD COLUMN month_charged bigint NOT NULL DEFAULT 0 CHECK (month_charged >= 0);
-- Whether the person lets Tara sign in, with a key of her own that is kept in their vault.
ALTER TABLE core.server ADD COLUMN tara_access boolean NOT NULL DEFAULT false;
-- The host key seen at the first sign-in. A different one later is refused.
ALTER TABLE core.server ADD COLUMN host_key text CHECK (char_length(host_key) <= 2000);
