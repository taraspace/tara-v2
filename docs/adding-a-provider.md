# Adding a model provider (or one model)

Do all of these, in this order. The usual way to lose an hour is skipping step 5 or 6: the code ships, the model
never shows, and nothing says why.

1. **Provider** in `config/routes.json` → `providers`: `"<id>": { "base_url": "…" }`. The id is lower case and is the
   prefix of its settings: `<ID>_API_KEY`, `<ID>_BASE_URL`.
2. **Route** in `routes` (`alias`, `provider`, `upstream_model`, `priority`, `enabled`, `provider_costs`) and a
   **price** in `prices` under the same alias. Real prices only; if a price is a guess, say `PLACEHOLDER` in the label.
3. **Code** only if the provider is not plain OpenAI-compatible, or takes `effort` its own way (see `bedrock.rs`,
   `nvidia.rs`, `nexus.rs` in `crates/gateway/src`). Register it in `crates/gateway/src/{config,lib,route}.rs`.
4. **Locally**: put `<ID>_API_KEY=…` and the id in `PROVIDERS=` in `services/core/.env.local` (never committed).
5. **Production key**: `gh secret set <ID>_API_KEY --env beta` (the environment is named `beta`; it is production).
   Every secret there is written to the server's `core.env` by `deploy.yml`, so no workflow edit is needed.
6. **`PROVIDERS`**: the id **must be in the `PROVIDERS` secret** (comma separated, no spaces), or its models are
   hidden from `/v1/models` and so from the model picker. Check the current value with the user (it cannot be read
   back from GitHub), add the id, set it again: `printf '%s' "a,b,nexus" | gh secret set PROVIDERS --env beta`.
7. **Deploy**: a changed secret is read only on the next deploy. Merge to `main`, or run the Deploy workflow.
8. Open the model picker signed in and confirm the model is there. A route in the file is only *added* to the
   database (`core.model_route`, `ON CONFLICT DO NOTHING`), so later edits to an existing route in the file change
   nothing; change it in HQ → Models or with a migration.

## Removing a model

Take it out of `config/routes.json` (route and price) **and** add a migration that sets `enabled = false` on its
`core.model_route` rows (see `0050_retire_models.sql`). The file alone does not remove it, because the database
keeps its rows. Never delete rows: old chats and usage records name the model. Fellows save no model, so they need
nothing. New chats start on `DEFAULT_CHAT_MODEL` (`crates/gateway/src/lib.rs`), which leads `/v1/models`; to retire that
one, choose the next first (a test fails otherwise).
