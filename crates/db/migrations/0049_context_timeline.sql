-- The Context timeline: one snapshot per model step, compaction events, and turns a person keeps verbatim.
ALTER TABLE core.turn ADD COLUMN pinned boolean NOT NULL DEFAULT false;

CREATE TABLE core.context_step (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    turn_id uuid NOT NULL REFERENCES core.turn(id),
    chat_id uuid NOT NULL REFERENCES core.chat(id),
    model text NOT NULL,
    context_window bigint NOT NULL,
    budget bigint NOT NULL,
    -- Tokens planned for the call: instructions, tools, chat_summary, earlier, current, turn_summary, used.
    tokens jsonb NOT NULL,
    tools integer NOT NULL DEFAULT 0,
    digests integer NOT NULL DEFAULT 0,
    -- What the provider reported for this step once its reply was saved.
    prompt_tokens bigint,
    completion_tokens bigint,
    at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX context_step_chat_idx ON core.context_step (chat_id, id);
CREATE INDEX context_step_turn_idx ON core.context_step (turn_id, id);

CREATE TABLE core.context_event (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    chat_id uuid NOT NULL REFERENCES core.chat(id),
    turn_id uuid REFERENCES core.turn(id),
    -- The last context_step written before the event, to place it on the timeline.
    step_id bigint,
    kind text NOT NULL,
    detail jsonb NOT NULL DEFAULT '{}',
    at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX context_event_chat_idx ON core.context_event (chat_id, id);

ALTER TABLE core.context_step ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.context_event ENABLE ROW LEVEL SECURITY;
