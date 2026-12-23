# Calendar and planner

An app with no routes of its own (`/v1/apps/calendar`, `crates/calendar`); signed in only. An event is seen by its
owner and invited guests (by handle), and does not exist (404) for anyone else or across a block; only the owner
changes, cancels or restores it, a new time asks guests again, and cancelled events are kept. Tasks are their
owner's alone and are archived, never deleted. `plan_day` only proposes; `schedule_tasks` saves, all or none, after
a yes. Times need an offset; zone arithmetic is left to Postgres. Bookings (`public.booking`, services/api) are
read onto both calendars and changed only on the booking page. On the web it is an Orbit app
(`apps/web/components/panel/calendar-app.tsx`). Gaps: no desktop screen, ICS, invite emails, Meet room or event
thread; Gather meetings are not on it; core events and tasks do not yet block booking slots.
