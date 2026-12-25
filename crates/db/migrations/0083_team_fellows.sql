-- Fellows in a team (docs/teams.md). `account_id` is the team, which pays; `member_id` is the member who made it, and
-- none is the team's one shared Fellow. A person's own Fellow has no `member_id` either: its account is a person.
ALTER TABLE core.fellow ADD COLUMN member_id uuid REFERENCES core.account(id);
-- Set when the owner or an admin paused a member's Fellow: only one of them starts it again.
ALTER TABLE core.fellow ADD COLUMN held_by uuid REFERENCES core.account(id);
-- What the shared Fellow's own runs may spend in a calendar month (UTC), wallet units; empty is no limit.
ALTER TABLE core.team ADD COLUMN fellow_limit bigint CHECK (fellow_limit >= 0);

-- A team's chat with no member is the shared Fellow's: everyone in the team now opens it. The first line is a person's
-- own chat, and the team itself, which is who the shared Fellow's runs are made as.
CREATE OR REPLACE FUNCTION core.opens_chat(chat_account uuid, chat_member uuid, who uuid) RETURNS boolean
LANGUAGE sql STABLE AS $$
    SELECT CASE WHEN chat_member IS NULL AND chat_account = who THEN true
        ELSE (chat_member IS NULL OR chat_member = who) AND EXISTS (
            SELECT 1 FROM core.team_member m JOIN core.team t ON t.id = m.team_id
            WHERE m.team_id = chat_account AND m.account_id = who AND m.removed_at IS NULL AND t.closed_at IS NULL)
    END
$$;
