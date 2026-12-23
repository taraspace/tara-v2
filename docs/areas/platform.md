# Platform (carried over from akmrouter)

`crates/platform` holds akmrouter's support tickets, announcements, storage buckets (Lightsail), databases (Neon),
CI runners (EC2 and a GitHub App), email (SES) and recommendations, raw: its handlers as they were, its tables as
`core.akm_*` (`0023_platform.sql`), its credit on `tara_wallet` (paid credit only). They are Orbit apps (`storage`,
`databases`, `runners`, `email`, `recs`, `support`, `announcements`, actions in `src/actions.rs`), shown by the plain
`ActionsApp` screen, and Tara has them in chat (`Platform::chat_specs`, acting as the chat's owner). Recommendations
embed through the gateway (Titan). Staff are tara admins or active `core.staff`. Gaps: one crate for all of them (each
should get its own, with `rules.rs` and tests), no tests, raw screens, SES inbound and event webhooks not mounted,
runners off (no GitHub App or EC2 keys), MCP does not offer them, akmrouter's API-key routes are not served.

Tara can run commands on a person's server (`run_on_server`, `crates/cloud/src/ssh.rs`) with Lightsail's short-lived
key and certificate, so no private key is stored and a server needs no key of the person's. It asks first; commands
and output are never logged. Tara has no tool for API keys (made, listed and revoked only from the person's own screens, so a key
never enters a chat's history; issue #141). Gaps: no host key pinning when Lightsail sends none, no file upload but heredocs.
