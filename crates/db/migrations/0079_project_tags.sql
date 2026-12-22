-- Projects: a listing may carry up to 15 tags, so a project can be found by more of what it is.
ALTER TABLE core.project DROP CONSTRAINT project_tags_check;
ALTER TABLE core.project ADD CONSTRAINT project_tags_check CHECK (cardinality(tags) BETWEEN 1 AND 15);
