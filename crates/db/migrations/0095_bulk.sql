-- One more kind of gateway work: one instruction over many texts at once (`crates/bulk`). It only widens what is allowed,
-- so the code before it keeps working.
ALTER TABLE core.model_route DROP CONSTRAINT model_route_kind_check;
ALTER TABLE core.model_route ADD CONSTRAINT model_route_kind_check
    CHECK (kind IN ('chat', 'embedding', 'rerank', 'image', 'speech', 'search', 'segment', 'transcribe', 'translate', 'document', 'bulk'));
