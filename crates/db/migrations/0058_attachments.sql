-- Chat attachments too big for a message (a book, a data file): the bytes live in the private bucket under
-- `attachments/{account}/{id}`; this row says who owns them. A file is `pending` until the bucket holds all of it.
CREATE TABLE core.attachment (
    id uuid PRIMARY KEY,
    account_id uuid NOT NULL REFERENCES core.account(id),
    name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
    size bigint NOT NULL CHECK (size > 0),
    content_type text NOT NULL,
    state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'ready')),
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL
);
CREATE INDEX attachment_account_idx ON core.attachment (account_id, created_at DESC);
ALTER TABLE core.attachment ENABLE ROW LEVEL SECURITY;
