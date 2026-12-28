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

**OpenCode Go (provider `opencode`, 2026-12-29):** one flat monthly plan serves MiMo V2.6 Flash (Xiaomi) and Muse Ember 1.1 (Meta) at
`opencode.ai/inference/go/openai/v1`. Every call carries `x-opencode-session`, a hash made in `crates/gateway/src/opencode.rs`, else it is refused. Members
pay twice the makers' list price. The plan has limits for all of TaraSpace together (5 hours, a week, a month): past one the model answers "unavailable" and
nobody is charged. The plan is meant for one buyer's own coding tools and its terms forbid passing it on without OpenCode's written yes; the owner said on
2026-12-29 that OpenCode agreed. **Never add `beam-contributor` or `iceman-contributor-free`:** they are free because they train on what they are sent, which
we promised never happens; a test refuses them. Muse Ember keeps requests 30 days and Meta refuses some regions.

**Hidden models (Settings, Models):** a person turns makers or single models off in their picker. Saved per account (`core.hidden_model`, `GET`/`PUT
/v1/hidden-models`, `crates/chat/src/hidden.rs`; a session or Taraspace key, never a Gateway key). It changes the picker only: a hidden model still answers
when named, new models of a hidden maker are hidden, one model always stays, and in a team the team's own list decides. Gap: the CLI and desktop
list every model.
