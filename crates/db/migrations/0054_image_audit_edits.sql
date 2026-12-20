-- Edits: which tool made the picture, and the picture it started from (kept like the result, for abuse review).
ALTER TABLE core.image_audit ADD COLUMN tool text;
ALTER TABLE core.image_audit ADD COLUMN source_sha256 text;
ALTER TABLE core.image_audit ADD COLUMN source_key text;
