-- Chats are either normal sessions or a fellow's own channel. Both use the same chat engine,
-- turns, tools, billing and Brain; only Sessions lists and session-only actions filter by kind.
ALTER TABLE core.chat ADD COLUMN kind text NOT NULL DEFAULT 'session' CHECK (kind IN ('session', 'fellow'));

UPDATE core.chat c
SET kind = 'fellow'
WHERE EXISTS (SELECT 1 FROM core.fellow f WHERE f.id = c.id);

CREATE INDEX chat_live_kind_idx ON core.chat (account_id, kind, updated_at DESC) WHERE archived_at IS NULL;
