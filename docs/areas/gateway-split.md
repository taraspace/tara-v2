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

**OpenCode Go (provider `opencode`, 2026-12-29):** one flat monthly plan serves small models of several makers (MiMo, Muse Ember, Hy4.1 flash, GPT 6 Luna,
and the Flash models of Qwen, GLM, DeepSeek and MiniMax) at `opencode.ai/inference/go/openai/v1`. Every call carries `x-opencode-session`, a hash made in
`crates/gateway/src/opencode.rs`, else it is refused. It also refuses a message with `"tool_calls": null` (`route.rs` leaves such a null out for every provider). Members pay twice the list price. The plan has limits for all of TaraSpace together (5 hours, a week, a month;
GPT 6 Luna and MiniMax have the smallest): past one the model answers "unavailable" and nobody is charged. The plan is meant for one buyer's own coding tools and its
terms forbid passing it on without OpenCode's written yes; the owner said on 2026-12-29 that OpenCode agreed. Muse Ember and GPT 6 Luna keep requests 30 days and refuse some regions.

**Models that train on chats:** `beam-contributor` and `iceman-contributor-free` are free because their makers train on what they are sent. The owner chose to offer them
with a notice (2026-12-29): `trains` in `/v1/models`, shown in Settings, Models, and named on the privacy page. Gaps: the picker, the CLI and desktop do not say it.

**Google data and models that train (2026-12-29):** the first time Tara calls a Google app (Colab too) for someone, their account is marked in
`core.google_data`, before the call and for good, since the data stays in chats, summaries and notes. From then on the gateway refuses that account every
model that `trains` (`chat::complete`, by payer and by acting member, so digests, helpers and API keys too), and their chat may not go to another gateway
(`upstream.rs`). Someone already on another gateway cannot use Google apps. **This is what we told Google: never loosen it.** Gaps: the whole account loses those
models, not only its chats with Google data; the picker still shows them; connected apps that are not Google's are not covered.

**NVIDIA is off** (2026-12-29, `disabled_providers` in `config/routes.json`): its hosted endpoint is under trial terms that let it use what it is sent.
Turn it on only with a contract that says otherwise.

**Hidden models (Settings, Models):** a person turns makers or single models off in their picker. Saved per account (`core.hidden_model`, `GET`/`PUT
/v1/hidden-models`, `crates/chat/src/hidden.rs`; a session or Taraspace key, never a Gateway key). It changes the picker only: a hidden model still answers
when named, new models of a hidden maker are hidden, one model always stays, and in a team the team's own list decides. Gap: the CLI and desktop
list every model.
