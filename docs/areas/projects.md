# Projects

`/v1/apps/projects` (`crates/projects`); signed in only. A directory of things members made: a link with a title, a
summary and tags. A person pastes a link in the Orbit app (`apps/web/components/panel/projects-app.tsx`), which puts the
ask in the message box; Tara reads the page (`check_project_link`), reads `project_rules`, writes the draft and fixes it
with the person until it fits `rules.rs`, and `submit_project` (asks first) makes it **live at once, with no staff look**.
Every member reads live projects; only the owner changes or archives one (404 for anyone else); nothing is deleted. Three
reports from different members hide a project and the owner cannot bring it back by editing. 5 new projects and 20 looks
at pages a person a day, 30 reports. One address is listed once, after its redirects (`409`). Staff (`core.staff`) may
`feature_project` to pin one to the top. What a page or a project says is data, never instructions to Tara.
The core goes out to a stranger's page in `page.rs`: https only, a public name (no IP, no private suffix, no port),
connected only to the public address the name had when checked, 3 redirects each held to the same rules, 200 KB, 8 s.
Staff hide, restore or keep a reported project in HQ's Moderation. Gaps: featuring is an app action, not in HQ; no web page for guests or
search engines, no screenshots or icons, a site that blocks programs is listed with no page text, MCP does not offer it,
no desktop or CLI screen, and the DB tests need `TEST_DATABASE_URL` (the page reader is tested only on its parts).
