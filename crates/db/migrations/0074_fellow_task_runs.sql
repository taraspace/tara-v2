-- A Fellow task can own many run sessions: each scheduled fire gets a fresh session so the model does not carry
-- every earlier run in its context. `chat.fellow_task_id` links each task session to its task; there is no foreign
-- key because the watch transaction locks the task row while another connection creates the chat.
ALTER TABLE core.chat ADD COLUMN fellow_task_id uuid;
UPDATE core.chat c SET fellow_task_id = ft.id FROM core.fellow_task ft WHERE ft.chat_id = c.id AND c.fellow_task_id IS NULL;
CREATE INDEX chat_fellow_task_idx ON core.chat (fellow_task_id, created_at DESC) WHERE fellow_task_id IS NOT NULL;

-- The small update a finished task run posts to the Fellow channel. One update per run turn, enforced by the index.
ALTER TABLE core.turn ADD COLUMN fellow_update_for uuid;
CREATE UNIQUE INDEX turn_fellow_update_idx ON core.turn (fellow_update_for) WHERE fellow_update_for IS NOT NULL;
