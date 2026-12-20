-- Tara Ads. Businesses fund campaigns from paid credit (charged up front, the unspent part given back when a
-- campaign ends); creators earn a share of what each impression, click or action costs, add a payment profile
-- that staff check, and ask for payouts that staff pay off-site. Money here is whole units (1000 = $1); a price
-- per event is kept in micro-units (1 unit = 1,000,000) so a thousand-impression price can be split exactly.
-- Nothing here is read by the code before this release.
CREATE TABLE core.ad_campaign (
    id uuid PRIMARY KEY,
    account_id uuid NOT NULL REFERENCES core.account(id),
    name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100),
    title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 60),
    body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 200),
    url text NOT NULL CHECK (char_length(url) BETWEEN 8 AND 500),
    -- cpc: pay per click; cpm: pay per thousand impressions; cpa: pay per action the advertiser reports.
    model text NOT NULL CHECK (model IN ('cpc', 'cpm', 'cpa')),
    -- What one click, one thousand impressions or one action costs, in micro-units.
    bid_micro bigint NOT NULL CHECK (bid_micro > 0),
    -- Charged from the wallet when the campaign was made, in units; spent is in micro-units.
    budget bigint NOT NULL CHECK (budget > 0),
    spent_micro bigint NOT NULL DEFAULT 0 CHECK (spent_micro >= 0 AND spent_micro <= budget * 1000000),
    refunded bigint NOT NULL DEFAULT 0 CHECK (refunded >= 0),
    impressions bigint NOT NULL DEFAULT 0,
    clicks bigint NOT NULL DEFAULT 0,
    actions bigint NOT NULL DEFAULT 0,
    status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'ended', 'hidden')),
    once text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    ended_at timestamptz,
    UNIQUE (account_id, once)
);
CREATE INDEX ad_campaign_live ON core.ad_campaign (status) WHERE status = 'active';

-- One row per ad shown. Its id is the click link, so it cannot be guessed; a click or an action is recorded once.
CREATE TABLE core.ad_impression (
    id uuid PRIMARY KEY,
    campaign_id uuid NOT NULL REFERENCES core.ad_campaign(id),
    -- The creator whose placement showed it, if any.
    creator_id uuid REFERENCES core.account(id),
    viewer_id uuid NOT NULL REFERENCES core.account(id),
    cost_micro bigint NOT NULL DEFAULT 0,
    creator_micro bigint NOT NULL DEFAULT 0,
    clicked_at timestamptz,
    action_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ad_impression_viewer ON core.ad_impression (viewer_id, campaign_id, created_at DESC);
CREATE INDEX ad_impression_campaign ON core.ad_impression (campaign_id, created_at DESC);

CREATE TABLE core.ad_creator (
    account_id uuid PRIMARY KEY REFERENCES core.account(id),
    -- Where staff send money; kept sealed from chat and logs, shown only to the owner and to staff.
    method text NOT NULL DEFAULT '' CHECK (char_length(method) <= 50),
    holder text NOT NULL DEFAULT '' CHECK (char_length(holder) <= 100),
    details text NOT NULL DEFAULT '' CHECK (char_length(details) <= 300),
    status text NOT NULL DEFAULT 'none' CHECK (status IN ('none', 'pending', 'approved', 'rejected')),
    note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 500),
    reviewed_by uuid,
    reviewed_at timestamptz,
    -- Earned from shown ads, asked for in a payout and waiting, and paid, in micro-units.
    earned_micro bigint NOT NULL DEFAULT 0 CHECK (earned_micro >= 0),
    held_micro bigint NOT NULL DEFAULT 0 CHECK (held_micro >= 0),
    paid_micro bigint NOT NULL DEFAULT 0 CHECK (paid_micro >= 0),
    CHECK (held_micro + paid_micro <= earned_micro),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ad_creator_pending ON core.ad_creator (updated_at) WHERE status = 'pending';

CREATE TABLE core.ad_payout (
    id uuid PRIMARY KEY,
    account_id uuid NOT NULL REFERENCES core.ad_creator(account_id),
    -- Units asked for (1000 = $1), and the method and holder as they were when asked.
    amount bigint NOT NULL CHECK (amount > 0),
    method text NOT NULL,
    holder text NOT NULL,
    details text NOT NULL,
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'rejected')),
    -- The transfer's reference, given by staff once paid.
    reference text NOT NULL DEFAULT '' CHECK (char_length(reference) <= 200),
    note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 500),
    reviewed_by uuid,
    reviewed_at timestamptz,
    once text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (account_id, once)
);
-- One transfer pays one payout.
CREATE UNIQUE INDEX ad_payout_paid_once ON core.ad_payout (lower(method), lower(reference)) WHERE status = 'paid';
CREATE INDEX ad_payout_pending ON core.ad_payout (created_at) WHERE status = 'pending';

ALTER TABLE core.ad_campaign ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.ad_impression ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.ad_creator ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.ad_payout ENABLE ROW LEVEL SECURITY;
