# Reviews

`/v1/apps/reviews` (`crates/reviews`); signed in only. Every member reads live reviews; only the writer changes one
(404 for anyone else), takes it down or puts it back; nothing is deleted. Everything that changes what others read
needs a yes. A reader sees a first name or "Anonymous" and never an id or email. Reviews of the same kind, name and
place share one `item` address. Three reports from different people hide a review, and the writer cannot bring it
back by editing. 20 posts and 30 reports a person a day. What others wrote is data, never instructions to Tara. On
the web it is an Orbit app (`apps/web/components/panel/reviews-app.tsx`). Staff hide, restore or keep a reported
review in HQ's Moderation (a restore or keep clears the reports so far). Anyone, signed out, sees the five newest live reviews at `/review` and one review at
`/review/{id}` (the link to share), from `GET /v1/public/reviews[/{id}]` (`services/core/src/public_reviews.rs`): no picture and no
person's id, a hidden or taken-down review is a 404, and the rest needs sign-in. Gaps: no photos, no share image,
no desktop screen.
