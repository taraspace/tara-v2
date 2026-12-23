# Connectors

`crates/connectors`: a member signs in to an outside service once and Tara calls that service's MCP server for them;
no broker (no Vercel Connect). GitHub (`https://api.githubcopilot.com/mcp/`) has no client registration, so it is our
own OAuth app (`GITHUB_CONNECTOR_CLIENT_ID`/`_SECRET`, callback `{WEB_ORIGIN}/v1/connectors/callback`); there is no
pasted-token path, and GitHub shows no Connect button until those two are set. Vercel (`https://mcp.vercel.com`) follows the MCP authorization spec (discovery, dynamic
registration cached in `core.connector_client`, PKCE, `resource`). Tokens are sealed with `CONNECTORS_KEY` (AES-GCM,
32 bytes base64) in `core.connector_token`; off without it. Routes `/v1/connectors` are signed-in session only, the
callback is bound by a one-time state. In chat: `list_connectors`, `connector_tools`, `connector_read` (only tools
marked `readOnlyHint`) and `connector_act` (asks first); what comes back is data. The screen is the Orbit app
`connectors` (`apps/web/components/panel/connectors-app.tsx`). Gaps: no tests, the GitHub OAuth app is not made,
Vercel may only accept clients it has approved, an MCP session is opened per call, not in `@tara/sdk`, MCP and API
keys cannot use it, no CLI or desktop screen.
