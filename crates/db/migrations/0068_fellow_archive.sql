-- Deleting a fellow takes it off the person's list without erasing its history: the row is archived,
-- its tasks stop, and its chat is archived. Only live fellows count toward the 10-fellow limit.
ALTER TABLE core.fellow ADD COLUMN archived_at timestamptz;
CREATE INDEX fellow_live_idx ON core.fellow (account_id, created_at DESC) WHERE archived_at IS NULL;
