-- What Brain knows about a chat: a short title, a one or two sentence summary and an embedding of both, so chats
-- that are about the same thing sit together on the map. Written by the core after a reply (and by a slow backfill
-- for old chats); the chat itself is not changed. Plain real[] (256 numbers, unit length): similarity is computed in
-- the core over one person's chats, so no database extension is needed.
CREATE TABLE core.chat_brain (
    chat_id uuid PRIMARY KEY REFERENCES core.chat(id),
    account_id uuid NOT NULL REFERENCES core.account(id),
    title text NOT NULL DEFAULT '',
    summary text NOT NULL DEFAULT '',
    embedding real[] NOT NULL DEFAULT '{}',
    model text NOT NULL DEFAULT '',
    -- How many finished replies the chat had when this was written.
    turns integer NOT NULL DEFAULT 0,
    -- A row with no embedding is a claim by a copy of the core that is working on it; after a while it may be taken again.
    tries integer NOT NULL DEFAULT 0,
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX chat_brain_account_idx ON core.chat_brain (account_id, updated_at DESC);
ALTER TABLE core.chat_brain ENABLE ROW LEVEL SECURITY;
