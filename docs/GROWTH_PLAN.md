# TaraSpace growth plan

Last updated Dec 21, 2026

Ideas to bring TaraSpace more members and more revenue, read from the tara-v2 repository (main at commit feb0186). Each idea says where it comes from in the code. Where an idea is a guess and not something the code shows, it says so. This file is updated on each hourly planning pass.

## Do next

1. **Let people buy credit themselves.** Today the only ways to get paid credit are staff adding it in HQ, a distributor paid off-site, or a promotion. The Bag shows a balance and offers, with no Add credit button. Every paid feature (chat, Images, Servers, Deployments, the Gateway API) stops at “Insufficient credit”. Effort: large. Touches a new payments crate (akmrouter’s payments module is listed as not moved in docs/features.md), crates/wallet (grant\_in with the payment id as the once key), a webhook route in services/core, and apps/web/components/panel/bag-app.tsx.
2. **Give new members starter credit.** FREE\_WEEKLY is 0 in crates/wallet/src/lib.rs, so a new member’s first message to Tara can fail before they see what Tara does. The promotions crate already grants credit once per member with a budget cap and takes back what is left. Effort: small. Touches crates/promotions (auto-offer on first sign-in) and the chat’s out-of-credit message. Update 21 Dec: chat now loads tools only when needed (crates/chat/src/tool\_catalog.rs), which the team measured at about 5,500 tokens of tools per step instead of about 42,000. Each message costs less to serve, so the same starter credit now lets a new member do much more.
3. **Add a pricing page.** The marketing routes have no /pricing, and the chat only says “Replies use credit”. People need to see what $1 of credit buys before they pay. Effort: small. Touches apps/web/app/(marketing)/pricing, the model list and prices the core already serves at /v1/models, and platform-data.ts for checked facts. Needs real prices first (see Product changes, item 1).
4. **Turn the free site audit into a sign-up path.** /audit works signed out (5 a day per visitor) and the deep audit is a paid member feature. A clear “Get the deep audit” step after a guest’s free result is a natural reason to sign in and add credit. Effort: small. Touches apps/web/app/(marketing)/audit/page.tsx and components/audit/.
5. **Burmese and Thai landing pages for the Interpreter.** The Interpreter app already does Thai, English and Burmese, and the site’s docs have /my and /th routes, but the marketing pages are English only. A public page per language is something people in those markets would search for and share. Effort: medium. Touches apps/web/app/(marketing), lib/i18n.ts and seo.ts. Guess: that these markets are TaraSpace’s main audience; the languages chosen in the code point that way.

## Product as it stands

TaraSpace is a chat with Tara, an AI that works across apps, next to Orbit, a panel of apps (Notes, Calendar, Messages, Spaces, Images, Code, Interpreter, Servers, Deployments, Live, Gather and many more). Tara calls each app’s actions as tools, and the same actions are reachable from the CLI, the SDK and an API.

- **Sign-up:** Google, or email and password where turned on (services/api/src/auth.ts). Guests can open the chat and Orbit, but a message waits until they sign in.
- **Money:** one wallet, 1,000 units = $1. Paid credit comes from staff, distributors (vouchers, sending to members) and promotions. There is no card payment yet.
- **What earns:** model calls through Tara Gateway, Images, the deep site audit, Tarafold runs, sandboxes by the second, and Servers at the provider’s cost plus 30%.
- **Public pages that need no sign-in:** the landing page, /audit, /crafts, /review, /languages and the docs.
- **Many apps are marked in AGENTS.md as never run against the real provider** (Deployments, Servers, Interpreter, Images edits, attachments) and many prices are placeholders.

## Growth (more members)

- **Starter credit on sign-up.** See Do next, item 2. To keep it from being farmed, give it only to Google sign-ins and keep the existing per-member, once-only rule. Effort: small.
- **Referral credit.** A member’s invite link gives both people credit once the new member adds paid credit of their own. Nothing like it exists in the code yet. Effort: medium. Touches crates/promotions or a small new crate, and crates/wallet grants with once keys. Guess: that members will share links for credit.
- **Public share pages for artifacts.** Artifacts are small apps people and Tara make, but they can only be seen signed in. A “Made with Tara” share link would let each artifact bring visitors. Effort: medium. Touches crates/artifacts and a public route; the frame must keep allow-scripts without allow-same-origin.
- **Meet links as an entry point.** Anyone with a call link who signs in can join (Gather). A clear join page that explains Tara in one line turns each call into a sign-up chance. Effort: small. Touches apps/web/app/meet.
- **Local-language marketing pages.** See Do next, item 5. Effort: medium.
- **A few hero features on the landing page.** The product has dozens of apps; a new visitor needs three reasons to sign up. Pick the ones that work end to end today. Effort: small. Touches components/marketing/landing. Guess: which three; that needs usage numbers from HQ.

* **New, 19 Dec: a public model and price list.** docs/features.md says the model catalog needs a sign-in or a key. A public page listing each model and its price is something developers search for, and it gives them a reason to make a Gateway key. Effort: medium. Touches the core’s model list route, a new marketing page, and seo.ts. Needs real prices first.
* **New, 19 Dec: send the home page’s second button to something that works.** Since commit 605bd1e the home page’s second button is “Read documentation”, which goes to /docs. AGENTS.md says those docs are unchecked drafts. Until they are checked, a button to the free site audit (/audit), which works signed out, shows a visitor something real. Effort: small. Touches apps/web/components/marketing/landing/platform-landing.tsx. Guess: that the audit converts better than the docs; it needs a click count to confirm.

- **New, 20 Dec: let Fellows deliver their results, so people come back.** Fellows (added in commit 870eca8) are agents that run a brief on a schedule. Their results stay in their own chat, and AGENTS.md lists “no delivery channel yet” as a gap. An email or a Messages note when a run finds something brings members back to TaraSpace without them having to remember to look. Effort: medium. Touches crates/fellows and the email code in crates/platform. Guess: that members want results pushed to them. Update 21 Dec: a finished run now posts its result as a card in the Fellow’s own channel, so results show inside TaraSpace; email or a phone notice is still missing.

* **New, 20 Dec: public share links for Unslop videos.** Unslop (added 20 Dec) is a feed of short vertical videos, but a video can only be watched signed in. A share link that plays the video signed out, with a link preview and a sign-up button under it, lets each video bring new visitors from other apps. Effort: medium. Touches crates/unslop, a new public route like the existing public reviews one, and a web page. The link should only show live videos that passed the judge.
* **New, 20 Dec: let new creators upload to Unslop without credit.** Each Unslop upload is judged by a model on the uploader’s credit, and a judge that fails for lack of credit leaves the video pending. New members start with no credit, so their first videos may never go live. Paying for the first few judges, or giving starter credit (Do next, item 2), removes that wall for the people a video feed needs most. Effort: small. Touches crates/unslop and crates/promotions.

## Revenue

- **Self-serve credit.** See Do next, item 1. Effort: large. Card payments plus a local option where cards are rare (for example PromptPay in Thailand; for Myanmar, distributors and vouchers may stay the main path). The local options are a guess and need checking.
- **Grow the distributor network.** The distributors crate already works: stock at up to 8% off, vouchers, sending credit by handle. Where card payment is hard, recruiting a few distributors is the quickest revenue. Effort: small in code, mostly outreach. Touches nothing new; the HQ distributor screen exists.
- **Developer API customers for Tara Gateway.** Gateway keys, scopes and spend caps exist. The Anthropic Messages and Responses APIs from akmrouter (so tools like Claude Code and Codex keep working) are listed as not moved yet. Moving them makes the Gateway something developers can switch to. Effort: large. Touches crates/gateway.
- **Servers and one-click apps.** Servers carry a 30% margin and Deployments installs open-source apps on them in one press. Both are built but never run against real Lightsail, Docker or Caddy. Getting them working end to end turns them into a steady monthly earner, since terms are prepaid. Effort: medium. Touches crates/cloud and crates/deployments.
- **Credit packs with a bonus.** Larger top-ups add a little extra credit, which pulls more money in up front. Effort: small once payments exist. Guess.
- **Ads.** docs/ads.md has a full plan, credit only, 60% shared with places that show ads. Since 20 Dec it is built (crates/ads), with businesses paying from added credit and creators earning 70%; see “Show the first ads” below. Effort: large.

* **New, 19 Dec: decide what the Shop sells, then build it.** The new home page has a “Discover digital products” section with a Browse Shop link, but AGENTS.md says the Shop and Tarapoints are not built. A Shop where members sell digital products (designs, artifacts, templates) for credit, with TaraSpace keeping a share, would be a second revenue line that grows with members. Until it exists, the link sends visitors to an empty place. Effort: large. Touches a new shop crate, crates/wallet, and bag-app.tsx. Guess: that members have products to sell. Update 21 Dec: docs/orbit-app-contributions.md now proposes Tara Factory, where members build Orbit apps with Tara and sell them as listings (free, one-time, subscription or per action), with Tara keeping a fee and sellers paid like Ads creators. The first pieces (crates/factory, packages/app-sdk, an app registry with seller and price fields) landed in commit f172881. That is the natural Shop. To earn from it early: decide Tara’s fee now, start with a few first-party paid apps to prove the payment path, and link the home page’s Shop section to it once one listing works.

- **New, 20 Dec: ready-made Fellows with the cost shown up front.** Each Fellow run is an ordinary chat turn on the owner’s credit, so every Fellow is steady, repeat spending. Today the cost of a run is not shown before creating one. A few templates built on apps that already work (a weekly site audit of your own site, a daily news summary, a weekly check of a code project) with an estimated monthly cost would make Fellows easy to start and easy to trust. Effort: medium. Touches crates/fellows (templates and a cost estimate), fellow-list.tsx, and crates/audit for the audit template. Needs self-serve credit (Do next, item 1) to pay off fully. Since commit 2d10783 one Fellow can hold up to 20 tasks, each on its own schedule, so a template can be one assistant with several jobs (for example a weekly audit and a daily summary); the web still has no task list, so templates would also be the first way to see a Fellow’s tasks.

* **New, 20 Dec: show the first ads, starting in the Unslop feed.** Tara Ads now takes campaigns and charges for views and clicks, but AGENTS.md says no ad slot is placed in any screen yet, so it earns nothing. Unslop, the new short video feed, is the natural first place: an ad every so many videos, marked “Ad”. Before real money runs through it, staff need a way to review and pause a campaign, which AGENTS.md also lists as missing. Effort: medium. Touches components/panel/unslop-app.tsx, crates/ads (review and pause), and apps/hq/components/ads.tsx.

## Product changes

- **Measure real prices before selling.** The Interpreter, Images, deep audit (40 units) and Tarafold prices are marked as placeholders. Selling below cost loses money on each use. Effort: small to medium. Touches config/routes.json and the price rows owners set in HQ.
- **A helpful out-of-credit moment.** When a reply fails for lack of credit, show what happened and the way to get credit (buy, voucher, or claim an offer), not just an error. Effort: small. Touches the chat screens and the Bag.
- **Finish fewer apps, fully.** AGENTS.md lists many apps with “never run against the real provider”. Each app that works end to end is something to market; each half-built one is a support risk. Effort: ongoing.
- **Mobile.** There is no mobile app yet (apps/mobile is “later” in docs/plan.md). The web chat on a phone is the first thing many people in these markets will see, so it should be checked as a first-class screen. Effort: medium. Guess: that most visitors are on phones.

## Pass log

- 19 Dec 2026: first pass, at main commit feb0186. The live site could not be opened from where this pass ran, so everything here comes from the code.

* 19 Dec 2026, second pass, at main commit 605bd1e: one change since the first pass (a new home page header and footer). Added a public model and price list, a better second home page button, and the Shop.

- 20 Dec 2026, at main commit 870eca8: Fellows (scheduled agents) and Tara reading her own context were added. Added Fellow templates with cost shown, and Fellow results delivered by email or Messages.

* 20 Dec 2026, at main commit 9393ac3: Tara Ads and Unslop (short video feed) were added. Updated the Ads idea, and added showing the first ads in Unslop, public Unslop share links, and free judging for new creators.

- 21 Dec 2026, at main commit f172881: Tara Factory (members build and sell Orbit apps) started, tools are now loaded only when needed, and Fellows post run results in their channel. Refined starter credit, the Shop and Fellow delivery.
