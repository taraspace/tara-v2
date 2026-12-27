-- What the person has already seen of a Fellow, so their buddy brings only what is newer. Two marks: closing "a run
-- failed" must not also hide a result they have not read. Everything before this counts as seen. Both only add, so the
-- code before this one works as it did.
ALTER TABLE core.fellow
    ADD COLUMN updates_seen_at timestamptz NOT NULL DEFAULT now(),
    ADD COLUMN trouble_seen_at timestamptz NOT NULL DEFAULT now();
CREATE INDEX turn_fellow_updates_idx ON core.turn (chat_id, finished_at DESC) WHERE fellow_update_for IS NOT NULL;
