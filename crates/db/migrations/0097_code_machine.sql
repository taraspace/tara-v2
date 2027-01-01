-- A project's own files and its machine are kept the same. `files_at`: when the two were last equal, so opening a
-- machine copies only what changed since. `removed`: files deleted while no machine ran, to delete there too.
ALTER TABLE core.code_project ADD COLUMN files_at timestamptz;
ALTER TABLE core.code_project ADD COLUMN removed text[] NOT NULL DEFAULT '{}';
-- `web`: a machine that starts with a website's tools installed and its page already served.
ALTER TABLE core.code_project DROP CONSTRAINT code_project_size_check;
ALTER TABLE core.code_project ADD CONSTRAINT code_project_size_check CHECK (size IN ('small', 'medium', 'large', 'web'));
