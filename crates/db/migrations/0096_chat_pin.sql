-- A session its person keeps at the top of their list. Only adds a column, so the code before it keeps working.
ALTER TABLE core.chat ADD COLUMN pinned_at timestamptz;
