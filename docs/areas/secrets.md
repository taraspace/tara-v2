# Secrets

`crates/secrets` is the member's vault (`0028_secrets.sql`): API keys, passwords, tokens and SSH keys. A value goes
in or comes out only through `/v1/secrets` (signed-in session only, API keys refused, someone else's is a 404), from
the Orbit app `secrets` (`apps/web/components/panel/secrets-app.tsx`, client `createTaraSecrets`); no app action or
chat tool takes or returns one. Tara has `list_secrets`, `ask_for_secret` (opens the paste form filled in, through
`show` id `new:NAME:kind`), `make_ssh_key` (Ed25519, gives the public half) and `archive_secret` (asks first). Tara
writes `{{secret.NAME}}` in any tool's arguments: `ChatTools::call` fills it in just before the tool runs (`fill`),
so the chat keeps only the name, and replaces every value of the member's with `[secret NAME]` in what any tool
returns (`redact`). A secret the member turned off for Tara refuses the call. Each version is sealed with its own
data key, and that key with `SECRETS_KEY` (off without it); nothing is deleted, every set, use, reveal and change is
in `core.secret_event` without the value. Gaps: the master key is an env var, not AWS KMS, and there is no key
rotation; showing a value needs no fresh sign-in; a use needs no yes of its own (only the tool's `ask_first`);
`local_` device calls are not filled (the CLI answers them, not `ChatTools`), and the CLI has no vault and no `tara secrets`; MCP and API
keys cannot use secrets; no sharing with a team, expiry or rotation reminders; connector tokens, gateway keys and
built-in keys keep their own sealing; no tests beyond name parsing; redaction catches exact values and long lines,
not a value re-encoded (base64, URL-escaped).
