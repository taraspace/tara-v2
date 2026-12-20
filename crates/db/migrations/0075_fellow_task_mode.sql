-- Each Fellow task chooses how its runs use sessions: `fresh` (default) gives every fire a new session so context
-- stays small; `continuous` keeps all runs in one task session for work that needs ongoing history.
ALTER TABLE core.fellow_task ADD COLUMN session_mode text NOT NULL DEFAULT 'fresh' CHECK (session_mode IN ('fresh', 'continuous'));
