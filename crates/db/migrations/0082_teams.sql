-- Teams: people, roles and one credit balance (docs/teams.md). Additive only, so the code before it keeps working.
-- A team is an account nobody signs in as, so the wallet, holds and ledger work for it as they are.
-- Not `kind`: queries that join accounts already say a bare `kind` for a column of their own (reviews), and would break.
ALTER TABLE core.account ADD COLUMN account_kind text NOT NULL DEFAULT 'person' CHECK (account_kind IN ('person', 'team'));

CREATE TABLE core.team (
    id uuid PRIMARY KEY REFERENCES core.account(id),
    name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 40),
    colour text NOT NULL CHECK (colour IN ('orange', 'green', 'blue', 'violet', 'pink', 'red')),
    created_by uuid NOT NULL REFERENCES core.account(id),
    -- Wallet units a calendar month (UTC); empty is no limit.
    monthly_limit bigint CHECK (monthly_limit >= 0),
    created_at timestamptz NOT NULL DEFAULT now(),
    closed_at timestamptz
);
ALTER TABLE core.team ENABLE ROW LEVEL SECURITY;

-- Someone who left keeps their row, so what they made still has a name.
CREATE TABLE core.team_member (
    team_id uuid NOT NULL REFERENCES core.team(id),
    account_id uuid NOT NULL REFERENCES core.account(id),
    role text NOT NULL CHECK (role IN ('owner', 'admin', 'member')),
    monthly_limit bigint CHECK (monthly_limit >= 0),
    joined_at timestamptz NOT NULL DEFAULT now(),
    removed_at timestamptz,
    PRIMARY KEY (team_id, account_id)
);
CREATE INDEX team_member_account_idx ON core.team_member (account_id) WHERE removed_at IS NULL;
-- Never two owners, whatever runs at once.
CREATE UNIQUE INDEX team_one_owner ON core.team_member (team_id) WHERE role = 'owner' AND removed_at IS NULL;
ALTER TABLE core.team_member ENABLE ROW LEVEL SECURITY;

-- By email, like Spaces: seen inside Tara by whoever signs in with that address, verified. No email is sent.
CREATE TABLE core.team_invite (
    id uuid PRIMARY KEY,
    team_id uuid NOT NULL REFERENCES core.team(id),
    email text NOT NULL CHECK (email = lower(email) AND char_length(email) BETWEEN 3 AND 254),
    invited_by uuid NOT NULL REFERENCES core.account(id),
    status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'accepted', 'declined', 'cancelled')),
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL DEFAULT now() + interval '7 days'
);
CREATE UNIQUE INDEX team_invite_open_idx ON core.team_invite (team_id, email) WHERE status = 'open';
CREATE INDEX team_invite_email_idx ON core.team_invite (email) WHERE status = 'open';
CREATE INDEX team_invite_by_idx ON core.team_invite (invited_by, created_at DESC);
ALTER TABLE core.team_invite ENABLE ROW LEVEL SECURITY;

-- 'give': the owner hands the team over and `to_id` must accept. 'take': an admin asks, and gets it at `ends_at`
-- if the owner is really gone.
CREATE TABLE core.team_handover (
    id uuid PRIMARY KEY,
    team_id uuid NOT NULL REFERENCES core.team(id),
    kind text NOT NULL CHECK (kind IN ('give', 'take')),
    from_id uuid NOT NULL REFERENCES core.account(id),
    to_id uuid NOT NULL REFERENCES core.account(id),
    status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done', 'refused', 'cancelled')),
    created_at timestamptz NOT NULL DEFAULT now(),
    ends_at timestamptz NOT NULL,
    -- Set when the owner opened Tara while a 'take' was open: the clock stops until they answer.
    owner_seen_at timestamptz
);
CREATE UNIQUE INDEX team_handover_open_idx ON core.team_handover (team_id) WHERE status = 'open';
ALTER TABLE core.team_handover ENABLE ROW LEVEL SECURITY;

-- Things to know, not to answer: invitations and handovers are read from their own tables.
CREATE TABLE core.team_notice (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    account_id uuid NOT NULL REFERENCES core.account(id),
    team_id uuid NOT NULL REFERENCES core.team(id),
    kind text NOT NULL CHECK (char_length(kind) <= 40),
    detail jsonb NOT NULL DEFAULT '{}',
    created_at timestamptz NOT NULL DEFAULT now(),
    seen_at timestamptz
);
CREATE INDEX team_notice_open_idx ON core.team_notice (account_id, id DESC) WHERE seen_at IS NULL;
ALTER TABLE core.team_notice ENABLE ROW LEVEL SECURITY;

-- The activity list. Never what was said in a session.
CREATE TABLE core.team_event (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    team_id uuid NOT NULL REFERENCES core.team(id),
    actor_id uuid REFERENCES core.account(id),
    kind text NOT NULL CHECK (char_length(kind) <= 40),
    detail jsonb NOT NULL DEFAULT '{}',
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX team_event_team_idx ON core.team_event (team_id, id DESC);
CREATE TRIGGER team_event_append_only BEFORE UPDATE OR DELETE ON core.team_event
    FOR EACH ROW EXECUTE FUNCTION core.ledger_is_append_only();
ALTER TABLE core.team_event ENABLE ROW LEVEL SECURITY;

-- What the team may use, one row each; a control with no row has its default (crates/teams/src/controls.rs).
CREATE TABLE core.team_control (
    team_id uuid NOT NULL REFERENCES core.team(id),
    control text NOT NULL CHECK (char_length(control) <= 40),
    value jsonb NOT NULL,
    changed_by uuid NOT NULL REFERENCES core.account(id),
    changed_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (team_id, control)
);
ALTER TABLE core.team_control ENABLE ROW LEVEL SECURITY;

-- A team session: `account_id` is the team, which pays; `member_id` is the one member who may read it.
ALTER TABLE core.chat ADD COLUMN member_id uuid REFERENCES core.account(id);
CREATE INDEX chat_member_idx ON core.chat (account_id, member_id, updated_at DESC) WHERE member_id IS NOT NULL;

-- The one rule for who opens a chat. A member who was removed, or whose team closed, opens nothing.
CREATE FUNCTION core.opens_chat(chat_account uuid, chat_member uuid, who uuid) RETURNS boolean
LANGUAGE sql STABLE AS $$
    SELECT CASE WHEN chat_member IS NULL THEN chat_account = who
        ELSE chat_member = who AND EXISTS (
            SELECT 1 FROM core.team_member m JOIN core.team t ON t.id = m.team_id
            WHERE m.team_id = chat_account AND m.account_id = who AND m.removed_at IS NULL AND t.closed_at IS NULL)
    END
$$;

-- What a session read or changed, for the lines in the team's Brain. The thing, never the words.
CREATE TABLE core.team_touch (
    chat_id uuid NOT NULL REFERENCES core.chat(id),
    team_id uuid NOT NULL REFERENCES core.team(id),
    kind text NOT NULL CHECK (kind IN ('note')),
    thing_id uuid NOT NULL,
    changed boolean NOT NULL DEFAULT false,
    at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (chat_id, kind, thing_id)
);
CREATE INDEX team_touch_team_idx ON core.team_touch (team_id, at DESC);
ALTER TABLE core.team_touch ENABLE ROW LEVEL SECURITY;

-- Which member caused a team's charge.
ALTER TABLE core.operation ADD COLUMN actor_id uuid REFERENCES core.account(id);
CREATE INDEX operation_actor_idx ON core.operation (account_id, created_at DESC, actor_id) WHERE actor_id IS NOT NULL;

-- Notes a team edits together: who changed it last, and a number that refuses a save made from an old copy.
ALTER TABLE core.note ADD COLUMN version integer NOT NULL DEFAULT 1;
ALTER TABLE core.note ADD COLUMN changed_by uuid REFERENCES core.account(id);
ALTER TABLE core.note ADD COLUMN by_tara boolean NOT NULL DEFAULT false;
-- What a team note said before each change, so it can be brought back.
CREATE TABLE core.note_version (
    note_id uuid NOT NULL REFERENCES core.note(id),
    version integer NOT NULL,
    title text NOT NULL,
    body text NOT NULL,
    changed_by uuid REFERENCES core.account(id),
    by_tara boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (note_id, version)
);
ALTER TABLE core.note_version ENABLE ROW LEVEL SECURITY;
