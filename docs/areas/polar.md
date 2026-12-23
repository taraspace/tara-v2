# Polar payments

`/v1/payments/polar` (`crates/polar`, `0077_polar_orders.sql`); signed-in session only (API keys refused), never an
app action or tool. A member buys Tara credit with Polar: `GET /v1/payments/polar` gives the range (5 to 1,000
units; 1 unit = $1 = 1,000 Tara credit units), and `POST /v1/payments/polar/checkout` `{units}` starts a Polar
checkout for the configured product (`POLAR_PRODUCT_ID`, `POLAR_ACCESS_TOKEN`) and returns its https `url`; the Bag
app has the buy form and redirects there, with `/settings/usage` as the return page (it shows a notice and refreshes
the balance while Polar confirms). Polar calls the public `POST /v1/payments/polar/webhook`: every delivery is
verified with `POLAR_WEBHOOK_SECRET` (Standard Webhooks, with Polar's older HMAC scheme tried too), and an
`order.paid` for the configured product records the order in `core.polar_order` and adds paid credit with
`tara_wallet::grant_in` (key `polar:{order_id}`) in one transaction, so retries count once. HQ has `/hq/polar`
(`audit.money`): whether checkout and webhook are configured, totals and the paid orders, with member names only
for staff who may see accounts. Off without the token and product (checkout) or webhook secret and product
(webhook). The product is Polar's "Taraspace credit": one-time, unit-based, $1 per unit, 5 to 1,000 units. Gaps:
refunds and disputes are ignored (no automatic take-back; staff handle them), no CLI or desktop buy screen, no
member order history screen, no test for creating a checkout against Polar (only the route refusals and the
webhook's credit, retry and forged-body refusal are tested).
