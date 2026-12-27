# API keys

`crates/auth`. Three things reach the core: a **session** (web, desktop, `tara login`), a **Taraspace key**
(`tara_sp_`, at most 5) and a **Gateway key** (`tara_gw_`, at most 50); the hidden **internal** key is Taraspace's
own chat and works only with `x-tara-service`. Old kinds read as new: `models` is `gateway`, `platform` is
`taraspace`, and a `taraspace` row named `Taraspace (built in)` is `internal`.

- **Gateway key** (`gateway_scoped`, `gateway_paid`): the models and the Orbit apps. No scopes: the models and the
  free apps. With scopes: only what it names, and a route with no scope of its own is refused. Paid apps (Code,
  sandboxes, `orbits.apps.{servers,code,storage,databases,runners,email,video}`, `PAID_APPS`) need their scope named even
  on an unscoped key. It never chats with Tara.
- **Taraspace key** (`control_caller`): everything a Gateway key reaches, plus chat with Tara and the wallet's
  balance. It cannot approve a chat call that makes or revokes keys or uses `{{secret.…}}` (`SIGN_IN_TO_APPROVE`
  in `crates/chat/src/store.rs`).
- **Key managers** (`key_manager`): a Taraspace key holding `taraspace.keys.gateway` (its only allowed scope) may make,
  list and revoke Gateway keys on `/v1/keys` and `/v1/gateway/keys`, but only those it made (`created_by_key`). They
  never outlive it, and revoking any key revokes the keys it made. No key makes a Taraspace key.
- **Session only** (`session`): making Taraspace keys, the chat gateway setting, the vault. No API key
  reaches the Secrets app (`KEYLESS_APPS`).
- A scope Tara does not know is refused, not dropped (no scopes means full access). No key may take the built-in
  key's name. No key is made for a person on their own.
