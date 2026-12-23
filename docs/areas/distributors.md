# Distributors

`/v1/apps/distributor` (`crates/distributors`); signed-in session only (`KEYLESS_APPS`), never MCP or chat tools.
A member applies; staff approve in HQ (`/hq/distributors`, `distributors.manage`). A distributor buys stock at a
discount of at most 8%, paid off-site and added only after staff approve the payment (one reference pays once).
Stock is `core.wallet.stock`, ledger pool `stock`, written only by `tara_wallet::stock_add_in` and
`stock_take_in`; it becomes paid credit (`grant_in`) when sent to a member by handle, a voucher is redeemed, or the
distributor moves it to their own balance. Voucher codes are kept as hashes and shown once; any member redeems
one. Every move has its own `once` key. Gaps: no card payment, no voucher expiry, plain actions screen, no CLI or
desktop screen of its own.
