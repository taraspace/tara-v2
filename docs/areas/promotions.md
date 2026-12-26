# Promotions

`crates/promotions` (`0046_promotions.sql`): credit every member may claim once, such as the launch credit. Owners make
one in HQ (`/promotions`: name, dollars each, at most $100, members at most, claim-until and credit-end times in UTC);
staff with `promotions.manage` pause, resume, end claiming and move the credit's end later (never earlier); only owners
raise the number of members. Every change is a `money` row in the audit log. A member claims at
`POST /v1/promotions/{id}/claim` (signed-in session only, API keys refused, a turned-off account refused) from the Bag;
`GET /v1/promotions` lists open ones and their own. The claim, the count against the budget and `grant_in` (key
`promo:{id}`) are one transaction, so the budget is never passed and nothing is given twice. The credit is ordinary
paid credit. A watch (every 5 minutes, on every core copy, each claim locked and rechecked) takes back what is left
when `credit_ends_at` passes, with `tara_wallet::take_back_in`: spending after the grant counts against the
promotion first, so a member's own credit is never taken. Gaps: CLI and desktop have no screen (the SDK has
`promotions` and `claim`); no web banner outside the Bag; nothing stops one person claiming from many accounts
beyond sign-in; the DB tests for claiming and taking back are not written (only who is refused and the rules).

## Welcome gift

Every new person gets $30 (`tara_wallet::SIGNUP_GIFT`) of ordinary credit once, with nothing to claim. `tara_auth`
gives it in the transaction that creates their `core.account`, on their first signed-in request (wallet key and kind
`signup`). It does not end. Members from before it, and teams, get nothing. It is not a promotion: no budget and no pause
in HQ, so changing or stopping it is a code change and a deploy. An open promotion is still offered in the Bag on top
of it. Gaps: someone staff add credit to in HQ before their first sign-in already has an account, so gets no gift; one
person with many sign-ins gets it each time.
