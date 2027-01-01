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

**Data** (`traffic.rs`, `0102_server_traffic.sql`): a plan includes `transfer_gb` a month, in and out together. Over it, each GB
**sent** costs `extra_gb_price` ($0.24, twice the provider's, held by a test), rounded up, from added credit. Read from the provider's
metrics each hour, or every round once half is used; the month's totals are kept, so a late number is still counted. What
credit cannot pay is owed: the server stops, and the debt is paid before it starts again. Deleting one reads it a last
time, and what it used counts against the next server of the same plan that month, as the provider does it. Without
`lightsail:GetInstanceMetricData` nothing is counted, and an error is logged: **the key must have it in production.**
Gaps: the provider's numbers are some minutes late, so the last minutes before a delete, or a debt left at a delete, are ours.

**Tara's access** (`access.rs`): only when the person says so (`taraAccess`). An Ed25519 key is made in their vault
(`SERVER_{12 hex}_KEY`, not usable as `{{secret.NAME}}`), its public half goes to the server marked `tara-access`, and
only `exec` reads the private half. Turned off, the line leaves the server and the key is archived. The host key of the
first sign-in is kept and a different one is refused. Running commands, Deployments, `look_at_server` and
`read_server_logs` all need it. Letting her in to a server made without it goes through Lightsail's short-lived
certificate once, which needs `lightsail:GetInstanceAccessDetails`; without that the person adds the line by hand.

**A server of their own** (`own.rs`, `0103_own_server.sql`, rows with `own`): one they already have at any company, reached over SSH.
`connect_server` takes the address, the user and the port, makes Tara's key in their vault, and answers with `setup`, one command
the person runs there once; no password or private key of theirs comes here. `setup` goes away when Tara first gets in. It is free,
works with Servers for rent switched off (only the vault, `SECRETS_KEY`, is needed), and is left out of every charge, sync and
deletion; power, firewall, graphs and delete are refused, as they belong to the other company. `disconnect_server` takes only
Tara's key off it. Only public addresses, looked up once and kept; up to 10 at once and 20 made in a day, as Tara knocks at them.
One made again from nothing has a new host key and is refused: disconnect it and connect it again. Putting a website there needs Docker
and free ports 80 and 443, and its firewall is the person's to open; another web server found on those ports is left alone.

**Files** (`copy_to_server`, `copy_from_server`, in `services/core/src/chat_tools.rs`, by chat only): between a server and Spaces, or from an
attachment, whole, up to 20 MB, and each asks first. For people who would rather keep their things on their server; such files have no
copy here and no backup.

**How it is doing** (`watch.rs`): a fixed command reads processor, memory, disk and containers; `metrics` are the
provider's graphs and need `lightsail:GetInstanceMetricData`. Without it the screen draws what it saw since it opened.

**Screen:** `servers-app.tsx` (Welcome for someone with none, the dashboard of all servers live, one server's page with a switch
between servers), `servers-new.tsx` (New server: what it is for, what it costs for a day, a week or a month, who may go in),
`servers-own.tsx` (connecting one they have), `servers-parts.tsx`, `lib/servers/client.ts`. `health()` says how one is doing in words, the worst thing first, and `byMonthEnd()`
what it will have cost; both are tested. `list` also gives the projects on the servers, the credit and how many hours it lasts;
under 72 hours the screen warns. Words for people who never had a server: no "container", "instance" or "SSH" without saying what it is.

**The person's own key** (`keys.rs`, `0101_ssh_key.sql`): public keys are kept by name and picked for each new server. New server
offers to make one (`lib/servers/ssh-key.ts`: in the browser, the private half is downloaded and never sent), to upload a
`.pub`, or to paste it; a private key is refused in the browser and again in the core. Taking one off the list does not take it off a server.

Tara acts only on the instance names in `core.server` (`tara2-{SERVERS_ENV}-...`): the provider account also holds
other machines. Request bodies hold SSH keys and are never logged, nor are commands or their output. Tests use a
stand-in provider; **a run against real keys makes billed machines, so ask first.** Tried on real Lightsail on
2027-01-01 from a laptop: made in 10 seconds, Tara signed in after 26, a container served the web after about 75.
Gaps: no real terminal (editors do not work), no adding of the person's key after the server is made except by asking
Tara, the address changes when a server is stopped and started (no fixed address), no alerts outside this screen (the buddy does not
say that credit runs out), no snapshots, no CLI or desktop screen, and staff see only the charges.
