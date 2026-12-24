-- Sarvam: two more kinds of gateway work, translating and reading a document, and the Interpreter's pairs of English
-- with an Indian language. Every change only widens what is allowed, so the code before it keeps working.
ALTER TABLE core.model_route DROP CONSTRAINT model_route_kind_check;
ALTER TABLE core.model_route ADD CONSTRAINT model_route_kind_check
    CHECK (kind IN ('chat', 'embedding', 'rerank', 'image', 'speech', 'search', 'segment', 'transcribe', 'translate', 'document'));

ALTER TABLE core.interp_project DROP CONSTRAINT interp_project_pair_check;
ALTER TABLE core.interp_project ADD CONSTRAINT interp_project_pair_check
    CHECK (pair IN ('th-en', 'th-my', 'en-my', 'my', 'en-hi', 'en-bn', 'en-ta', 'en-te', 'en-mr', 'en-gu', 'en-kn', 'en-ml', 'en-pa', 'en-od'));

ALTER TABLE core.interp_piece DROP CONSTRAINT interp_piece_language_check;
ALTER TABLE core.interp_piece ADD CONSTRAINT interp_piece_language_check
    CHECK (language IN ('th', 'en', 'my', 'hi', 'bn', 'ta', 'te', 'mr', 'gu', 'kn', 'ml', 'pa', 'od', 'none'));
