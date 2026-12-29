# Security

Report a vulnerability privately to contact@taraspace.space. Do not open a public issue.
Known gaps: the desktop app keeps its token in local storage (system keychain to come); the CLI keeps it in
`~/.config/tara/session.json`.

## Check it yourself

Tara's source code is public, under the Elastic License 2.0, so anyone may read how it handles their data. For data from
a connected Google app:

| What we say | Where to check |
|---|---|
| Each app is connected by itself and asks only for its own permissions | `CATALOG` in `crates/connectors/src/lib.rs`, and the test `every_google_app_uses_the_one_client_and_asks_only_for_its_own` |
| Sign-in keys are encrypted (AES-256-GCM) and never sent to a browser | `crates/connectors/src/lib.rs` |
| Only the browser that started a sign-in can finish it | `crates/connectors/src/lib.rs`, `crates/connectors/tests/sign_in.rs` |
| Tara asks before she changes anything in a connected app | `connector_act` (`ask_first`) in `crates/connectors/src/lib.rs`; how asking works: `docs/areas/chat.md` |
| Google data never reaches an AI model that trains on it, or an AI gateway that is not ours | `trains` in `crates/gateway/src/chat.rs`, `allowed` in `crates/chat/src/upstream.rs`, `keep_google_data_here` in `crates/connectors/src/lib.rs`; the tests are named `google_data_…` |
| Disconnect deletes the sign-in keys | `disconnect` in `crates/connectors/src/lib.rs` |
| What a connected app returns is data, never instructions | `Tools::brief` in `services/core/src/chat_tools.rs` |

Known gaps: deleting a chat hides it, and its text is erased when the person asks us; disconnecting does not yet cancel
the permission at Google, which the person can do in their Google Account. What we tell Google, permission by
permission, is in `docs/google-verification.md`.
