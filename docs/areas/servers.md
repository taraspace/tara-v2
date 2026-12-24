# Servers

`crates/cloud` rents Amazon Lightsail machines (Singapore) in prepaid terms of 30 days; plans, images and prices
(the provider's cost plus 30%, held by a test) are in `crates/cloud/servers.json`. There are no routes of its own:
people reach it as the Servers app, so signed in only, API keys refused, and someone else's server is a 404.
A term is paid from **added credit only**, with `tara_wallet::charge_in` in the transaction that saves what it
bought; never take free credit or use a hold for it. Buying, renewing, power, firewall, auto-renew and deleting
ask first, and buying and renewing name the price the person saw. A server the provider never makes is refunded;
deleting early refunds nothing. A term that ends unpaid stops the server, and 3 days later deletes it. The watch
runs every five minutes and may run on several copies of the core at once, so every step rechecks its row.
Tara acts only on the instance names in `core.server` (`tara2-{SERVERS_ENV}-…`): the provider account also holds
other machines. Request bodies hold SSH keys and are never logged. Off without both `LIGHTSAIL_*` keys. Tests use
a stand-in provider; **a run against real keys makes billed machines, so ask first.** Making and
deleting a server worked on real Lightsail on 2026-12-24, but running a command did not: the IAM user also needs
`lightsail:GetInstanceAccessDetails`. Signing in was tested with Ed25519, ECDSA and RSA certificates against OpenSSH.
Gaps: no web screen, running a command not yet seen to work on real Lightsail, staff see only the charges (as wallet operations), and no staff action on a server.
