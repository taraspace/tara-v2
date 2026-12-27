-- The kit Tara uses for everything she makes for this person, without being asked: at most one. Someone with a single
-- kit has already said whose brand it is. Code from before this never reads the column.
ALTER TABLE core.design_kit ADD COLUMN every_time boolean NOT NULL DEFAULT false;
UPDATE core.design_kit k SET every_time = true
WHERE NOT EXISTS (SELECT 1 FROM core.design_kit other WHERE other.account_id = k.account_id AND other.id <> k.id);
CREATE UNIQUE INDEX design_kit_every_time_idx ON core.design_kit (account_id) WHERE every_time;
