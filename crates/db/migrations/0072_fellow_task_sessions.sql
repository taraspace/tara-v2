-- Each Fellow task gets its own chat/session so its runs keep their own context and audit trail.
-- The Fellow channel stays for the person's conversation with the Fellow; a task's scheduled runs go to its session.
ALTER TABLE core.chat DROP CONSTRAINT IF EXISTS chat_kind_check;
ALTER TABLE core.chat ADD CONSTRAINT chat_kind_check CHECK (kind IN ('session', 'fellow', 'fellow_task'));

-- Nullable for a blue-green deploy: the old code still inserts tasks without a session; the new code creates one lazily.
ALTER TABLE core.fellow_task ADD COLUMN chat_id uuid REFERENCES core.chat(id);
-- No foreign key here: the watch transaction locks the task row while it starts a run in another connection.
ALTER TABLE core.turn ADD COLUMN fellow_task_id uuid;
CREATE UNIQUE INDEX fellow_task_chat_idx ON core.fellow_task (chat_id) WHERE chat_id IS NOT NULL;
CREATE INDEX turn_fellow_task_idx ON core.turn (fellow_task_id, seq) WHERE fellow_task_id IS NOT NULL;

-- Existing tasks get a fresh session. Runs already saved stay in the Fellow channel as history; new runs use the task session.
DO $$
DECLARE
    task_row record;
    task_chat uuid;
BEGIN
    FOR task_row IN
        SELECT ft.id, ft.account_id, f.name, ft.brief
        FROM core.fellow_task ft JOIN core.fellow f ON f.id = ft.fellow_id
        WHERE ft.chat_id IS NULL
    LOOP
        task_chat := gen_random_uuid();
        INSERT INTO core.chat (id, account_id, title, kind)
        VALUES (
            task_chat,
            task_row.account_id,
            left(task_row.name || ' · ' || regexp_replace(task_row.brief, '\s+', ' ', 'g'), 160),
            'fellow_task'
        );
        UPDATE core.fellow_task SET chat_id = task_chat WHERE id = task_row.id;
    END LOOP;
END $$;
