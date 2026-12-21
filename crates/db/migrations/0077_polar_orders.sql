-- Polar credit purchases: one row per paid order, recorded in the same transaction as the wallet grant
-- (`tara_wallet::grant_in`, key `polar:{order_id}`). The order id is Polar's and makes retries count once.
CREATE TABLE core.polar_order (
    order_id uuid PRIMARY KEY,
    account_id uuid NOT NULL REFERENCES core.account(id),
    product_id text NOT NULL,
    units integer NOT NULL CHECK (units > 0),
    -- What was added to core.wallet.paid (1,000 to the dollar).
    tara_units bigint NOT NULL CHECK (tara_units > 0),
    amount_cents bigint NOT NULL CHECK (amount_cents >= 0),
    currency text NOT NULL CHECK (char_length(currency) BETWEEN 3 AND 3),
    status text NOT NULL,
    checkout_id uuid,
    paid_at timestamptz NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX polar_order_account_idx ON core.polar_order (account_id, created_at DESC);

ALTER TABLE core.polar_order ENABLE ROW LEVEL SECURITY;
