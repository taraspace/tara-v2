-- Buddy: the little one on the message box that brings what needs the person. What is waiting is read from where it
-- lives (messages, questions), never copied here. These hold only the person's choice of buddy, what they put off,
-- and a star for each thing they answered. No words anyone wrote are kept.

-- Which buddy, the same on every device. No row: nothing chosen yet.
CREATE TABLE core.buddy (
    account_id uuid PRIMARY KEY REFERENCES core.account(id),
    choice text NOT NULL CHECK (choice ~ '^[a-z]{2,20}$'),
    name text NOT NULL DEFAULT '' CHECK (char_length(name) <= 20),
    throws text NOT NULL DEFAULT 'own' CHECK (throws ~ '^[a-z]{2,20}$'),
    -- Apps they do not want brought to them.
    quiet text[] NOT NULL DEFAULT '{}' CHECK (cardinality(quiet) <= 50),
    updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE core.buddy ENABLE ROW LEVEL SECURITY;

CREATE TABLE core.buddy_item (
    account_id uuid NOT NULL REFERENCES core.account(id),
    -- Where it came from, and its id there. A newer message is a new item, so it is brought again.
    source text NOT NULL CHECK (source ~ '^[a-z][a-z0-9-]{1,39}$'),
    item text NOT NULL CHECK (char_length(item) BETWEEN 1 AND 200),
    -- Put off until then.
    later_until timestamptz,
    -- Answered: its star.
    done_at timestamptz,
    PRIMARY KEY (account_id, source, item)
);
CREATE INDEX buddy_item_star_idx ON core.buddy_item (account_id, done_at) WHERE done_at IS NOT NULL;
CREATE INDEX buddy_item_later_idx ON core.buddy_item (account_id, later_until) WHERE done_at IS NULL;
ALTER TABLE core.buddy_item ENABLE ROW LEVEL SECURITY;
