# Servers

`crates/cloud` rents Amazon Lightsail machines (Singapore); plans, images and prices (twice the provider's cost,
held by a test) are in `crates/cloud/servers.json`. People reach it as the Servers app, so signed in only, API keys
refused, and someone else's server is a 404. Off without both `LIGHTSAIL_*` keys.

**Money:** paid by the hour as the provider bills it: each hour as it starts, for as long as the server exists (stopped
too), never more than the plan's price in a calendar month (UTC; `rules::month_cost`, price / 744 an hour). From
**added credit only**, with `tara_wallet::charge_in` in the transaction that moves `expires_at` (the time paid until).
Starting one needs 72 hours of credit there. Without credit it is stopped, starts again by itself when there is enough,
and is deleted 3 days later. Deleting ends the charges; the started hour is not given back. One the provider never makes
is refunded. Hours missed while the core was down are paid in the next round. `terms_paid` and `auto_renew` are unused:
drop them in a later release. The watch runs every five minutes, maybe on several copies of the core, so every step
rechecks its row.

**Tara's access** (`access.rs`): only when the person says so (`taraAccess`). An Ed25519 key is made in their vault
(`SERVER_{12 hex}_KEY`, not usable as `{{secret.NAME}}`), its public half goes to the server marked `tara-access`, and
only `exec` reads the private half. Turned off, the line leaves the server and the key is archived. The host key of the
first sign-in is kept and a different one is refused. Running commands, Deployments, `look_at_server` and
`read_server_logs` all need it. Letting her in to a server made without it goes through Lightsail's short-lived
certificate once, which needs `lightsail:GetInstanceAccessDetails`; without that the person adds the line by hand.

**How it is doing** (`watch.rs`): a fixed command reads processor, memory, disk and containers; `metrics` are the
provider's graphs and need `lightsail:GetInstanceMetricData`. Without it the screen draws what it saw since it opened.

**Screen:** `servers-app.tsx`, `lib/servers/client.ts`: the list, New server, and a page with Overview (live, every 10
seconds while shown), Containers with logs, Console (one command at a time) and Settings (access, ports, power, delete).

**The person's own key** (`keys.rs`, `0101_ssh_key.sql`): public keys are kept by name and picked for each new server. New server
offers to make one (`lib/servers/ssh-key.ts`: in the browser, the private half is downloaded and never sent), to upload a
`.pub`, or to paste it; a private key is refused in the browser and again in the core. Taking one off the list does not take it off a server.

Tara acts only on the instance names in `core.server` (`tara2-{SERVERS_ENV}-...`): the provider account also holds
other machines. Request bodies hold SSH keys and are never logged, nor are commands or their output. Tests use a
stand-in provider; **a run against real keys makes billed machines, so ask first.** Tried on real Lightsail on
2027-01-01 from a laptop: made in 10 seconds, Tara signed in after 26, a container served the web after about 75.
Gaps: no real terminal (editors do not work), no adding of the person's key after the server is made except by asking
Tara, the address changes when a server is stopped and started (no fixed address), no alerts (also none before credit
runs out), no snapshots, no CLI or desktop screen, and staff see only the charges.
