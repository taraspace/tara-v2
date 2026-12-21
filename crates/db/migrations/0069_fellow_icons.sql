-- A fellow has an icon the screen draws beside its name. The core stores a short key;
-- the web maps keys to its icon set and falls back to sparkles for unknown ones.
ALTER TABLE core.fellow ADD COLUMN icon text NOT NULL DEFAULT 'sparkles' CHECK (char_length(icon) BETWEEN 1 AND 40);
