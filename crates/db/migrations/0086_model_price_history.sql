-- Every price a model has had. A trigger writes it, so a price changed in HQ, by a migration, by the seed file or by
-- hand is all recorded; who and why are known only for HQ, which names its audit row's writer and reason in the
-- transaction's settings. The code before this release changes prices as before and is recorded without a name.
CREATE TABLE core.model_price_history (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    at timestamptz NOT NULL DEFAULT now(),
    alias text NOT NULL,
    change text NOT NULL CHECK (change IN ('start', 'added', 'changed', 'removed')),
    -- {input_usd_per_million, output_usd_per_million, request_units}; null when there was or is no price.
    before jsonb,
    after jsonb,
    -- Null: not changed in HQ.
    actor_email text,
    reason text
);
CREATE INDEX model_price_history_alias_idx ON core.model_price_history (alias, id DESC);
ALTER TABLE core.model_price_history ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION core.model_price_json(p core.model_price) RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
    SELECT jsonb_build_object('input_usd_per_million', p.input_usd_per_million,
        'output_usd_per_million', p.output_usd_per_million, 'request_units', p.request_units)
$$;

CREATE FUNCTION core.record_model_price() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    who text := nullif(current_setting('tara.price_actor', true), '');
    why text := nullif(current_setting('tara.price_reason', true), '');
BEGIN
    IF TG_OP = 'UPDATE' AND NEW.alias = OLD.alias THEN
        IF core.model_price_json(NEW) IS DISTINCT FROM core.model_price_json(OLD) THEN
            INSERT INTO core.model_price_history (alias, change, before, after, actor_email, reason)
            VALUES (NEW.alias, 'changed', core.model_price_json(OLD), core.model_price_json(NEW), who, why);
        END IF;
        RETURN NULL;
    END IF;
    -- A renamed model is the old name's price removed and the new name's added.
    IF TG_OP IN ('UPDATE', 'DELETE') THEN
        INSERT INTO core.model_price_history (alias, change, before, actor_email, reason)
        VALUES (OLD.alias, 'removed', core.model_price_json(OLD), who, why);
    END IF;
    IF TG_OP IN ('UPDATE', 'INSERT') THEN
        INSERT INTO core.model_price_history (alias, change, after, actor_email, reason)
        VALUES (NEW.alias, 'added', core.model_price_json(NEW), who, why);
    END IF;
    RETURN NULL;
END $$;
CREATE TRIGGER model_price_recorded AFTER INSERT OR UPDATE OR DELETE ON core.model_price
    FOR EACH ROW EXECUTE FUNCTION core.record_model_price();

CREATE FUNCTION core.model_price_history_is_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'core.model_price_history is append-only';
END $$;
CREATE TRIGGER model_price_history_append_only BEFORE UPDATE OR DELETE ON core.model_price_history
    FOR EACH ROW EXECUTE FUNCTION core.model_price_history_is_append_only();
CREATE TRIGGER model_price_history_no_truncate BEFORE TRUNCATE ON core.model_price_history
    FOR EACH STATEMENT EXECUTE FUNCTION core.model_price_history_is_append_only();

-- What every model costs as the record begins.
INSERT INTO core.model_price_history (alias, change, after)
SELECT p.alias, 'start', core.model_price_json(p) FROM core.model_price p ORDER BY p.alias;
