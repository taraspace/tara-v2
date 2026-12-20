-- Unslop: a feed of short vertical videos. Every upload is made 9:16 by the core, judged by a model and shown by
-- score. Nothing is deleted: a video is hidden or taken down. Only the owner changes their own video.
CREATE TABLE core.unslop_video (
    id uuid PRIMARY KEY,
    account_id uuid NOT NULL REFERENCES core.account(id),
    title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
    caption text NOT NULL DEFAULT '' CHECK (char_length(caption) <= 500),
    -- Where it came from: 'upload' (a person's file) or 'tara' (made by an agent). Generated video comes later.
    origin text NOT NULL DEFAULT 'upload' CHECK (origin IN ('upload', 'tara')),
    video_key text NOT NULL,
    poster_key text NOT NULL,
    seconds real NOT NULL DEFAULT 0,
    bytes integer NOT NULL DEFAULT 0,
    -- pending: made, not yet judged. live: judged and shown. rejected: the judge said no. hidden: its owner took it down.
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'live', 'rejected', 'hidden')),
    score integer CHECK (score BETWEEN 0 AND 100),
    verdict jsonb NOT NULL DEFAULT '{}'::jsonb,
    rated_at timestamptz,
    views bigint NOT NULL DEFAULT 0,
    likes integer NOT NULL DEFAULT 0,
    once text NOT NULL CHECK (char_length(once) BETWEEN 1 AND 160),
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX unslop_video_once_idx ON core.unslop_video (account_id, once);
CREATE INDEX unslop_video_feed_idx ON core.unslop_video (score DESC, created_at DESC) WHERE status = 'live';
CREATE INDEX unslop_video_owner_idx ON core.unslop_video (account_id, created_at DESC);
ALTER TABLE core.unslop_video ENABLE ROW LEVEL SECURITY;

CREATE TABLE core.unslop_like (
    video_id uuid NOT NULL REFERENCES core.unslop_video(id),
    account_id uuid NOT NULL REFERENCES core.account(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (video_id, account_id)
);
ALTER TABLE core.unslop_like ENABLE ROW LEVEL SECURITY;

-- What a member has been shown, so the feed does not repeat itself.
CREATE TABLE core.unslop_seen (
    video_id uuid NOT NULL REFERENCES core.unslop_video(id),
    account_id uuid NOT NULL REFERENCES core.account(id),
    seen_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (account_id, video_id)
);
ALTER TABLE core.unslop_seen ENABLE ROW LEVEL SECURITY;
