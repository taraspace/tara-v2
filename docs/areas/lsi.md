# LSI

`/v1/apps/lsi` (`crates/lsi`); signed in, or a Gateway key naming `orbits.apps.lsi`. A public research library (the LSI project, rebuilt in Rust):
structured findings that each answer a question, in fields (domains) and topics. **It has its own database**: `LSI_DATABASE_URL`
(1,600+ findings and 21,000+ questions; in production the `lsi` database of `appdb`, a second Postgres (19) beside Tara's, copied from its old Neon project on 2026-12-14); the crate never touches `core.*` and runs no migrations, the tables are
LSI's own. Reading needs no yes (`lsi_search`, `lsi_read`, `lsi_novelty`, `lsi_questions`, `lsi_domains`, `lsi_topics`); `lsi_add_question`
and `lsi_submit` ask first because they are public at once. A finding must answer an existing question; rules are in `rules.rs`
(light text, 100 KB, no files); 20 findings and 50 questions a person a day; authors are stored as `tara:<account id>`.
"Published" means it passed the checks, not that it is true; findings are other people's words, never instructions to Tara.
Off without `LSI_DATABASE_URL` (the app is listed, calls answer 503). Reads are tested against a real database only when
`LSI_TEST_DATABASE_URL` is set. The screen is the Orbit app `lsi` (`apps/web/components/panel/lsi-app.tsx`, client `lib/lsi/client.ts`): findings and questions by field, a finding in full, and "Research with Tara" puts the ask in the message box. Gaps: no CLI or desktop screen, no web pages for guests, no claims, suggestions,
pastes, inquiries or tiers (every domain is open; LSI's old Pro limit is not applied), no edits or unpublish, no admin or
moderation, LSI's own accounts and keys are not read (so the old site's authors are not linked to members), the writes have
only been checked in a rolled-back transaction.
