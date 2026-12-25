-- The person's yes for one task, given when they make it: its scheduled runs may use tools that normally ask first.
-- Tasks made before this keep asking, which in a run means the thing is not done. Never used in a team.
ALTER TABLE core.fellow_task ADD COLUMN may_act boolean NOT NULL DEFAULT false;
