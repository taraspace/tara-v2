-- A fellow's chat has the fellow's id. It used to be made on the first run, so a fellow that had not run yet
-- opened as "not in your account". Make the missing ones; a chat that exists is left alone.
INSERT INTO core.chat (id, account_id, title)
SELECT f.id, f.account_id, f.name FROM core.fellow f
ON CONFLICT (id) DO NOTHING;
