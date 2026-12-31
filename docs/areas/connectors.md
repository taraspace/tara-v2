# Connectors

`crates/connectors`: a member signs in to an outside service once and Tara calls that service's MCP server for them;
no broker (no Vercel Connect). The MCP client, the OAuth calls and the address rules are `tara_mcp`'s (`remote.rs`,
`oauth.rs`, `safe.rs`): change them there, both layers use them.

- **Services** are the `CATALOG` list. `Auth::Discover` (Vercel, Notion, Linear, Atlassian, Sentry, Neon, Cloudflare)
  follows the MCP authorization spec and needs no keys: adding one is one entry, then
  `cargo test -p tara-connectors -- --ignored --nocapture` reads whether it lets Tara register. `Auth::App` is our own
  OAuth app: GitHub (`https://api.githubcopilot.com/mcp/`, `GITHUB_CONNECTOR_CLIENT_ID`/`_SECRET`, callback
  `{WEB_ORIGIN}/v1/connectors/callback`), which shows no Connect button until those two are set.
- **Google** is `Auth::App` too, since it takes no registration: Colab, Docs, Sheets, Slides, Calendar, Tasks and
  Contacts, by Google's own MCP servers (`https://<name>.googleapis.com/mcp/v1`). All share one client
  (`GOOGLE_CONNECTOR_CLIENT_ID`/`_SECRET`, same callback) in the Google project `tara-connectors`, kept apart from the
  website sign-in's project so that Google's limits on this one never stop anyone signing in to Tara. Each member uses
  their own Google account and connects each app by itself; an app asks only for its own scopes. A new Google app needs
  its API and its MCP API enabled in that project, and its scopes on the consent screen (Data Access).
- Colab runs code on the member's own Colab, never on ours. Its tools get 630 seconds (`wait`); others get 60.
  Google was seen to end a call after 300 seconds (2026-12-31): the guide tells Tara to run longer work as its own process.
- **Google's review:** ours are "sensitive" scopes at most, a free review. **Gmail, Drive and Google Chat are left out on
  purpose** (2026-12-28): reading them is "restricted", which needs an outside security check, paid, every year. A test
  keeps their scopes out. Until Google approves, people see an unverified-app warning and 100 people at most may connect,
  counted over the project's life.
- What we tell Google, the reasons for each scope and the video script: `docs/google-verification.md`. The notice in the
  app is `GoogleNote`; the privacy page has the same promises (`/privacy#google`).
- **Only active staff see Google's Workspace apps until Google approves them** (`find_for`, `list`): Google asks for this of
  a public app. Then set the variable `GOOGLE_CONNECTORS=on` in the GitHub environment and deploy. Colab is open to all.
  `GOOGLE_REVIEWERS` (account ids, comma separated) shows them to Google's reviewers too, without making them staff; empty it after approval.
- **Google data is kept from models that train and from other gateways**: `keep_google_data_here`, `gateway-split.md`.
- **Long tool lists** (over `LONG_LIST` characters) reach Tara as names and short descriptions; she asks again with a
  tool's exact name for its inputs.
- **Tara as a client:** our client metadata document (`/v1/connectors/client.json`) where the service reads one and the
  site is https, else registered once and kept in `core.connector_client` (secret sealed), with a secret when the
  service takes no public clients. Registered again when the service says it does not know Tara, when the secret runs
  out, and when a member starts again after a sign-in that never came back.
- **Only the browser that started a sign-in may finish it** (cookie `tara_sign_in`, its hash in
  `core.connector_flow.browser`): otherwise a link sent to a member would save their access to the sender's account.
  Never drop this check. The member's own MCP servers use the same one.
- **Tokens** are sealed with `CONNECTORS_KEY` (AES-GCM, 32 bytes base64; off without it) in `core.connector_token`,
  with the client they were given to. One caller renews at a time (`renewing_until`), the others wait. A 401 renews and
  calls again, once. A service that is down leaves the sign-in alone; one that refuses the refresh token sets `ended`
  (`needsSignIn` in the list), and nothing is tried until the member signs in again.
- **Routes** `/v1/connectors` are signed-in session only. The callback sends the browser back with
  `connect=ok|refused|expired|failed`; the web has its own words for each.
- **In chat:** `list_connectors`, `connector_tools`, `connector_read` (only tools marked `readOnlyHint`) and
  `connector_act` (asks first); what comes back is data. A tool call is never tried twice except after a 401.
- **Screen:** the Orbit app `connectors` (`apps/web/components/panel/connectors-app.tsx`): Connected (theirs; opens
  first unless there are none), Explore (every service under its `group`, with search), and, only where
  `MCP_CUSTOM` is on, the person's own servers beside them (`connector-servers.tsx`, `mcp.md`). A service opens to its page (`connector-page.tsx`): `examples` put words
  in the message box, and its tools, those that only look things up apart from those that can change something, come from
  `GET /v1/connectors/{id}/tools` (asked of the service each time, nothing kept). Icons are Orbit's plain style, not the
  services' logos. `group` and `examples` are in the `CATALOG`; a new service needs an icon in `connector-page.tsx`.
- **Tests:** `crates/connectors/tests/sign_in.rs`, against a stand-in service whose refresh tokens work once.

Gaps: Colab was signed in to for real on 2026-12-28 (local only, with an earlier client); no other Google app has been yet, and Docs, Sheets and
Slides ask for no Drive scope, which Google's guide also lists; of the services added on 2026-12-27 only Notion has been signed in to for real, and any other may only accept
clients it has approved; tools cannot be listed before connecting, since services show them only to a signed-in person; disconnecting forgets the tokens here but does not cancel them at the service; an MCP session is opened
per call; not in `@tara/sdk`; MCP and API keys cannot use it; no CLI or desktop screen.
