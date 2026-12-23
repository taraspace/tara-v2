# Gateway split

Chat reaches Tara Gateway over HTTP like any customer (`crates/chat/src/upstream.rs`): `POST {GATEWAY_URL}/v1/chat/completions`
(default this core) with the person's **built-in key**, so the gateway holds and settles credit. The built-in key
(`core.api_key.kind = 'taraspace'`, `tara_auth::builtin_key`) is made on first use, one per person, sealed with a key
derived from `CORE_API_KEY`, listed as locked, never revoked by them, and accepted only with `x-tara-service:
CORE_API_KEY`. Keys people make are `kind = 'models'`. A person may send chat to another OpenAI-compatible gateway
(`/v1/chat-gateway`, signed-in session only; presets or a custom https name, never an IP or internal host): their
key is sealed in `core.model_gateway`, that gateway bills them, and Tara charges nothing for those tokens. The
screen is the Gateway section of the Models app. Gaps: search, recs, the model list, efforts and `warm` still call
the gateway in-process, so `tara-chat` still depends on `tara-gateway`; `platform` keys are not made yet; the CLI
cannot set another gateway; a chat on another gateway still offers Tara's model and effort pickers; no tests.
