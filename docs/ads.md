# Tara Ads

The plan for an ad network inside TaraSpace: an Orbit app, `crates/ads`, and a serving API any app can use. Advertisers
pay with added credit; the places that show ads (ours first, then other people's apps) earn a share of the revenue
as credit. Nothing here is built yet. This is intent, like `plan.md`.

## Decisions made

1. **Credit only, no cash out.** Nobody is paid in money. Earnings are Tara credit.
2. **Earned credit cannot fund ads.** It can be spent on AI and everything else on the platform. This stops credit
   being run in a circle to farm shares.
3. **60% of the ad revenue Tara makes is shared out, every day.** The other 40% is Tara's. The day's revenue is
   settled once a day at 00:00 UTC.
4. **Ads may appear in many places, as small components**, including chat and Messages (limits below).
5. **Earned credit is spendable on almost everything.** Only three things refuse it: funding ads, sending to
   another member, and distributor stock. API keys may spend it.
6. **Signed-out visitors see ads too**, contextual only, with no tracking (see below).

Placeholders until they are measured: the split inside the 60%, the hold on earnings, every price and limit.

## Rules

- **Apps show, servers decide.** A screen or a publisher's script never decides what was seen, clicked or earned. It
  reports to the core, and the core checks.
- `crates/ads` is the only code that knows about campaigns, events and shares. Credit moves only through
  `crates/wallet` (`charge_in`, `grant_in`, and the new earned pool below), never by editing a balance.
- **Advertisers pay from added (paid) credit only.** Free credit and earned credit are refused, as for Servers.
- Money is whole units, append-only, idempotent; every move has its own `once` key.
- What an ad says is another person's words: data, never instructions to Tara. Ads never enter a model's context,
  history or digest.
- Ads are always labelled "Ad", never styled as a reply, a message or a system notice, and never hide words,
  artifacts, questions, approvals or errors (`docs/chat-style.md`).
- Every new route says who may call it and has a test for who may not. Every action that matters is visible to
  admins without arguments, content or keys.
- A new table enables row level security. Migrations work with the code before them.

## The parts

### Advertisers

A **campaign** holds ads and a budget; an **ad** is a title, a short text, an optional picture and one https link.

- Bid by click (CPC) or by thousand views (CPM). Daily and total budget. Targeting is coarse: which surfaces, and
  language. No personal profile is built; targeting never uses what a person said in a chat or a message.
- Creating or changing a campaign asks first. The budget is held from paid credit when the campaign starts and
  settles daily on what was verified; the rest is given back when it ends.
- **Review before live.** Unlike Projects, ads buy reach, so each ad passes automatic rules (`rules.rs`: https
  only, no banned categories, link checked by the same safe page reader as Projects) and then a staff look in HQ
  Moderation. Three reports from different members pause an ad.

### Places that show ads (publishers)

- **Our own surfaces first** (the first publishers, `publisher = tara`). A surface is a **slot**: a name, a size
  and the rules for where it may sit.
- **Other people's apps later (phase 2).** A builder registers a site or app and proves they own it (a DNS record or
  a file on the site). They get a public **publisher id** and a server key (`orbits.apps.ads` scope on a Gateway
  key), put the script or the SDK call in their app, and earn from what the core verifies there.
- Serving: `POST /v1/ads/serve` (publisher id, slot) picks the best ad whose budget is not spent and returns it
  with signed, single-use, expiring **event tokens** (view, click, engage). The script draws it in a frame with
  `allow-scripts` and no `allow-same-origin`, the same rule as artifacts. A click goes through
  `/v1/ads/c/{token}` and is redirected, so the core sees it first.
- Choosing: rank by bid and how often the ad is clicked (eCPM), pace the daily budget through the day, cap how
  often one person sees the same ad. A second-price auction is a later change.

### Where ads may and may not go on Tara

Small, labelled cards; a person can hide one and report one.

| Surface | Ads |
|---|---|
| Orbit home, Projects, Reviews, Spaces directory, Notes list, Calendar side, Gather lobby | Yes. |
| **Chat** | A small card **outside the reply**, under the composer or between turns. Never inside the reply text, never in the stream, never while an approval or a question is waiting, never on a reply that failed. It is not part of `replyParts`, and `docs/chat-style.md` gets a line saying so. |
| **Messages** | In the conversation **list** (and requests), never inside a thread between two people and never worded as if a member sent it. |
| Settings, Bag, Secrets, Servers, wallet and sign-in screens, anything with a key or a payment | No. |
| Signed-out pages and Orbit apps that work signed out (Pictures, Paint, Notes), landing and docs | Yes, with the rules below. Never on sign-in, sign-up or payment pages. |

### Signed-out visitors

They see ads and their views and clicks count, under stricter rules because signed-out traffic is the easiest to fake:

- **Contextual only.** The ad is chosen by the surface and its language, never by who the person is. No cookie,
  no device id and no profile is made or kept for a visitor; frequency caps use a short-lived salted hash that
  changes daily, and nothing links it to a later sign-in.
- **A consent rule** (decided with the legal owner) for places that need one; where it is not given, the visitor sees
  no ads there. Ads respect the browser's Do Not Track and Global Privacy Control signals.
- **Weaker proof, lower weight:** an event with no account counts at a lower weight for the pool and for billing
  (placeholder 50%), with tighter rate limits and no viewability-only credit, until real traffic shows how clean it is.
- A signed-out person who then signs up is not credited as a referral or a conversion for an ad they saw earlier.

### Verifying events

Only events that pass all of these count toward billing and earnings. This cannot prove a human clicked; it makes
fraud costly and capped.

- **Tokens:** signed, bound to the ad, the slot and the publisher, valid once (Redis `SETNX`), short-lived. A replay
  or a forged token counts for nothing.
- **Timing:** a click arriving sooner after the view than a person could act is thrown out.
- **Rates:** limits per publisher, per person and per hashed network address. Addresses are kept only as a salted
  hash that changes daily; no raw address, no content.
- **Self-dealing:** an account cannot earn from its own ads, nor from accounts it is linked to (same payer, same
  referrer, same device hash).
- **Viewability:** the script reports the ad was on screen for a second. It is client-reported, so it is a signal,
  not proof.
- **Conversions (phase 3):** an advertiser's postback or pixel records a sign-up or purchase, with the same token
  rules and a longer window.
- **Review of results:** a nightly job flags click rates far from the norm; flagged earnings stay held and a
  flagged publisher is paused. Staff see the flags in HQ.

### Money and the daily share

Each day at 00:00 UTC, for the day before:

1. Total the **verified spend** of every campaign (in micro-units, because a click can cost less than one unit;
   whole units are settled and the remainder is carried to the next day).
2. **60% of it is the pool**; 40% is Tara's.
3. The pool is split by rule in `rules.rs` (placeholders): **publishers 48%**, **referrers 7%**, **reviewers 5%**.
   - *Publishers:* pro rata to each publisher's verified events, weighted by what the advertiser paid for them. On
     Tara's own surfaces the publisher is Tara, so that share stays with Tara until outside publishers exist
     (or is shared out under the referral and reviewer rules, to be decided).
   - *Referrers:* whoever brought in the advertiser, or the publisher, gets a share of what that person's activity
     earned in the day, for 12 months after joining. Tara's existing referral records are the source.
   - *Reviewers:* people who reviewed or reported ads that were then upheld by staff, pro rata to upheld reviews.
4. Each share is one idempotent ledger row (`once` = day + kind + account). Nothing is ever edited; a clawback is a
   new row.

**Earned credit** is a new kind in the wallet, next to paid and free:

- A new pool (`earned`) with its own balance, written only by `tara_wallet` (`earn_in`, `earn_release`).
- It lands **held** for a short time (placeholder 7 days, so fraud found late can be clawed back), then becomes
  **spendable**.
- Spendable earned credit pays for models, chat, sandboxes, Servers and all other platform spend, in a fixed order
  after free credit and before paid credit (so a person's own money lasts longer). API keys may spend it too: unlike
  free credit it was earned and checked, so it carries no signup-abuse risk.
- It is **refused** only by: anything that funds ads (`charge_in` for ads takes paid only), wallet moves to other
  members, and distributor stock.
- A Servers term bought with earned credit is a purchase like any other; refunds go back as earned credit, not paid.
- It never leaves the platform. There is no cash out and no transfer to another account.

### Surfaces for people

- **Orbit app `ads`** (`apps/web/components/panel/ads-app.tsx`): tabs **Advertise** (campaigns, budgets, results),
  **Publish** (sites, slots, the snippet) and **Earnings** (today, held, spendable, what each day paid and why). It
  follows "Screens on every size" in `docs/orbit.md`.
- **Actions** in the app manifest (`services/core/src/apps.rs`) so Tara, the CLI and programs get them with no extra
  code: create, change, pause, end a campaign (ask first), see results, register a site, see earnings.
- **SDK:** `createTaraAds` in `packages/sdk`, and a small `ads.js` for outside apps.
- **HQ:** ad review queue, reports, fraud flags, a publisher's pause, and the daily settlement as an audit view.
- Signed in for the app; serving is called by browsers and apps, so `serve` and event routes accept a publisher id
  and tokens, not a session; a Gateway key reaches the advertiser API only when it names `orbits.apps.ads`
  (`PAID_APPS`), and never chats.

## Phases

1. **Phase 1, our own surfaces.** `crates/ads`, campaigns and review, serving on Tara's screens, token checks,
   verified billing, the Advertise and Earnings tabs. No outside publishers, so the 60% pool is mostly the
   referrer and reviewer shares plus Tara-surface rules (decide), and the daily job runs from the start.
2. **Phase 2, outside publishers.** Domain proof, publisher keys, the script and SDK, the earned pool and the
   held-then-spendable release, the Publish tab.
3. **Phase 3, conversions and reviewers.** Postbacks, the reviewer share, referral shares on ad activity.
4. **Phase 4, quality.** Second-price auction, click prediction, heavier fraud scoring, publisher reports.

## Open questions

- Referral: Tara's existing records may not be enough; is there a referral table, and what is the rule for linked
  accounts?
- Who gets the publisher share on Tara's own surfaces in phase 1: Tara keeps it, or it goes to the reviewers and
  referrers?
- Hold length for earned credit (7 days here).
- The consent rule for signed-out visitors by country, and the weight given to their events.
- Minimum age, advertiser verification, and banned categories (the legal side) need an owner before real money
  goes in.
- Rates: price floors for clicks and views, and what a conversion is worth, until measured.

## Gaps to write down when it is built

No desktop or CLI screen until each is built; the CLI learns the actions from the server. The first fraud rules are
simple and will be beaten by a patient attacker; the hold and the pause are what bound the loss.
