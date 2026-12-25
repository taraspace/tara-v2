# Tara Teams: build spec

Status: **the plan, 2026-12-25. Steps 1 to 4 are built, without Projects, and the shared and members' Fellows of step 6; what works today is `docs/areas/teams.md`.** Built differently: the routes are session only rather than app actions, and a takeover waits 30 days and pauses when the owner opens Tara. (`docs/team.md` is something else: how we work.)

A team is a small group that shares projects, chats with Tara, and one credit balance. It comes before team
extensions and the team Brain, because all of them need the same answer to "who is in this group, and what may they do?"

## Agreed

- A person can be in many teams, and always keeps their own private space.
- A team has its own credit, and the team's work is paid from it.
- Nothing personal is shared by default.
- Everything happens inside Tara: invitations, notices, handovers and low-credit warnings. No email.

## Words

| Word | Meaning |
|---|---|
| **Personal** | What everyone has today. Unchanged, and never visible to a team. |
| **Team** | People, roles and one credit balance. |
| **Project** | One piece of work in a team. Holds sessions and notes first; files and apps later. |
| **Team session** | One member's private chat with Tara, inside a team. |
| **Team Brain** | The shared picture of who is working on what. |

A switcher at the top of the sidebar picks Personal or a team. The message box in a team always says where the message
goes and who pays: "Shared with Bakery · paid by the team".

## Roles

| | Owner | Admin | Member |
|---|---|---|---|
| Work in own sessions, edit shared things, make projects | yes | yes | yes |
| Add credit to the team | yes | yes | yes |
| See the balance and their own spending | yes | yes | yes |
| See everyone's spending, set limits | yes | yes | no |
| Invite, and remove members | yes | yes | no |
| Decide which features, models and apps the team may use | yes | yes | no |
| Make team API keys | yes | yes | only with the **Make keys** right |
| Archive projects and shared things | yes | yes | no |
| Change roles, rename or close the team | yes | no | no |
| Hand the team to someone else | yes | can ask to take over | no |

**Rights (agreed for keys).** A right is one extra ability given to one member, without making them an admin. The first is
**Make keys**. The owner and admins give it and take it away; a member can never give it to themselves or pass it on.
Taking it away stops new keys; the keys they already made keep working until someone revokes them, and the screen asks
about that at the same moment. The same switch can later serve other things, such as managing secrets or servers.

One owner per team. The owner cannot leave before handing the team to someone else.
Version 1 limits: 10 members a team, 5 teams owned by one person, any number joined.

## Team credit

1. The team has its own wallet, separate from every member's. Whole units, same append-only ledger.
2. Any member can add credit from their own balance. It is a gift to the team: the screen says it cannot be taken back.
   Taking from the person and giving to the team is one transaction, with one key, so a retry counts once.
3. Every charge records **which member caused it**, so the team sees who used what.
4. An admin can set a monthly limit for each member. Charged and held credit both count, so many messages at once cannot
   pass the limit.
5. **When team credit runs out, Tara stops and says so. It never falls back to a member's own credit.**
6. Adding credit is a button for a signed-in person, never a tool Tara can call.
7. Closing a team keeps its records and its remaining credit; the owner can open it again. Nothing is paid out.

Later: buying straight into the team, automatic top-up.

### Team controls (agreed: admins decide what the team may use; details proposed)

One page for the owner and admins. It starts with three choices, and each switch under them can be changed alone:
**Save** (cheaper models, few extras), **Normal** (the start for a new team), **Everything**.

| Control | What it does |
|---|---|
| Models | which models members may pick, and which one is used first |
| Paid extras | web search, making pictures, voice, video, sandboxes: each on or off |
| Apps | which Orbit apps the team has |
| Fellows | on or off, how many each member may have, how often they may run |
| Spending | a monthly limit for the team, for each member, for each Fellow and for each API key |
| Large costs | one action above an amount the admins set waits for an admin's yes |

- Every switch shows its price, and what the team spent on it this month.
- The core enforces it, for sessions, subagents, Fellows and API keys alike; hiding a button is not enough. Tara is told what
  is off, so it says "your team turned off pictures" instead of failing.
- At 80% of a limit the admins are told; at 100% that thing stops, and work already running finishes or stops cleanly.
- When Tara gets a new paid feature, it starts **off** in every team until an admin turns it on.
- Turning something off keeps its data. A control never reaches a member's personal space.
- Every change to a control is in the activity list.

### Who is responsible for billing (proposed)

**The owner, always exactly one person.** They keep the team in credit, set the limits, get the low-credit notice, and
answer for the team if there is a problem. Members may chip in, but never have to.

- Credit is paid for first, so a team can reach zero but never owe money. Nobody can be left with a bill.
- The owner's personal credit is never used unless they add it to the team themselves.
- Handing the team over moves the responsibility too. Past records stay as they were.
- Later, for companies: a separate **billing** role, so an accountant can pay and see costs without reading any chats.

### Handing over the team

- **The owner can hand the team to any member** (agreed). The new owner must accept; until then nothing changes, and the
  owner can cancel. On yes, both roles change in one step, so there is never no owner or two. The old owner becomes an admin.
- **An admin cannot take or give away ownership at once** (agreed), or one admin could take the team and its credit. If the
  owner is gone, an admin can **ask to take over**: the owner is told inside Tara and has 14 days to refuse. No
  answer, and the admin becomes owner. Every member sees the request. Any sign-in by the owner shows it to them first.
- With no email, an owner on holiday may not see it. So if the owner opens Tara in that time, the clock stops until they
  answer: a takeover is only for an owner who is really gone (proposed).
- Both are signed-in screens, never a tool Tara can call.

### Notices

Tara has no general place for notices today, only Messages. So version 1 adds a small one for teams: a dot on the team
switcher and a **Waiting for you** list under it, with invitations, handovers, takeover requests, low credit and limits
reached. Things that need an answer stay until answered; the rest go once seen. New ones arrive live (`crates/realtime`)
and are kept in the database, so nobody misses one by being offline.

## Working in a team: private sessions, shared things (agreed)

This replaces the first idea of one chat with everybody in it. Picture: `docs/prototypes/teams.html`.

- **Each member has their own private sessions inside the team.** They work alone with Tara, on the team's things, and the
  team pays. Nobody else reads the conversation, the owner included.
- **The things are shared.** Tara in any member's session reads and edits the team's notes, calendar and files. Everyone sees
  the change live, with the name of who made it ("Sam with Tara").
- **The team Brain is the shared view:** people, their sessions and the things they touched, joined by lines. It shows who
  is working now. For someone else's session it shows the **title, a short summary, the time and what it touched**, never the
  words. A member is told this before their first team session. The summary leaves out anything the member marked private.
- **Two edits at once** must not lose work: an edit made from an old copy is refused, and Tara reads the new one and tries again.
- When a member leaves, the shared things stay. Their sessions stay in the Brain as title and summary only.
- Later: a member can share one whole session, so others read it or join it.
- **Look:** Personal is black and white; each team has one colour, used everywhere while you are in it. Left: my sessions.
  Middle: me and Tara. Right: the team's Orbit. On a phone these are three tabs.

### What Tara may use in a team session

Personal tools are **off** in version 1: email and other connectors, secrets, own MCP servers, personal files, notes,
messages, calendar, servers, and personal chat search. The person's own model gateway and memory are not used either.

Why, when the session is private? Its title and summary reach the Brain, and what Tara reads can end up in a shared note. And
a note written by one member could steer Tara while another member's email is open to it.

A tool is offered only if it is on a **team-safe list**: it reads nothing personal, and it charges the team if it costs
credit. The list starts small (web search, image making) and an app joins once it stores its things under the team.

## Orbit apps in a team (agreed: one shared app, separate data)

**One shared app, separate data.** There is one Calendar in the core for everyone. Opened in Personal it shows your things;
opened in Bakery it shows Bakery's. No copy of the app runs for each team, so 1,000 teams cost no more to run than their use.

- **The switcher decides.** Orbit shows the apps and data of the place you are in. A team app always shows the team's name
  and colour, so nobody writes a private note into a team by mistake.
- **The team owns what is made in it**, not the member who made it. It stays when that member leaves.
- **Everything made or changed says who did it.**
- **Moving something between Personal and a team is always a copy the person asks for**, never automatic.
- The owner and admins turn apps on or off for the team. Off hides the app and its tools, and keeps the data.
- What a member arranges on their own screen (tabs, sizes, Dock) stays their own.

| Kind | Apps | In a team |
|---|---|---|
| Team apps, first | Notes, Calendar with tasks, Spaces (files) | the team's own data |
| Team apps, later | Fellows, artifacts, designs, Code, servers | each needs its own check for cost, keys or several editors |
| Same for everyone | Tipitaka, Markets, NextEditor, LSI | nothing to separate; favourites stay personal |
| Personal only | Messages, People | not shown in a team |
| One personal, one team | Secrets, Connectors, API keys | the team has its own; a member's own are never seen or used there |
| Later modules | Fitness and others | told which team or person is asking, in the signed request |

An app is off in teams until it is on the team-ready list, so a new or forgotten app can never leak. Being on it means: its
data is the team's, it records who acted, its costs go to the team, its rules know the roles, two people changing one thing
at once cannot silently lose work, and its tests prove that outsiders and removed members get nothing.

In the code, almost every app already runs through one door, `Apps::perform(kind, user, tool, arguments)`, and keeps its data
by that account id. A team is an account too, so the door can check membership once and pass the team's id. What is missing:
apps get only one id, so they also need **who acted**; and apps with their own routes (Spaces, artifacts, attachments and
others) need the same check there. One helper does it for both, never a copy in each app.

### Code, API keys, secrets and connections (agreed: team-based; details proposed)

The same rule: the team has its own, apart from everyone's personal ones.

- **Code:** a project belongs to the team, and any member can open and work on it. Two people saving one file must not wipe
  each other's work: a save made from an old copy is refused and shows both. Today the last save wins, so this is built
  first. Machines are paid by the team, with one running machine for each project.
- **API keys:** made by the owner, an admin, or a member with the **Make keys** right (agreed). Named, paid by the team, with
  a monthly limit on each key. Shown once. A member sees and revokes only the keys they made, and what those keys spend counts
  toward that member's own monthly limit; the owner and admins see and revoke all. The
  team's key belongs to the team, so an app using it keeps working when its maker leaves, and the team is told to replace it
  because that person may have copied it. Version 1 of team keys is Gateway only: no team key can read chats, members or
  secrets.
- **Secrets:** a team vault. The owner and admins add, change and reveal; members can let Tara use one without seeing it.
  This is not a wall in Code: whoever can run code on a machine can print the secrets given to it. So a project gets only
  the secrets chosen for it, and the screen says so.
- **Connections (GitHub, Vercel):** the team connects its own account, by the owner or an admin. A member's personal GitHub
  is never used for team work. Commits say which member asked.
- **Servers, databases and deployments:** last. They bill for as long as they exist, so only the owner and admins make or
  delete them, and a team with no credit needs a clear rule for what happens to a running server.

When someone leaves: their access ends at once, their running team machines stop, and the owner sees a list of the keys
and secrets they could have copied.

### Fellows in a team (agreed: many; details proposed)

A team holds many Fellows, of two kinds:

- **One shared Fellow, the team's own.** Everyone reads it and talks to it. Off until the owner or an admin turns it on.
- **Members' Fellows.** Any member can make their own inside the team, up to 3 each, the way they have their own sessions
  there. Its conversation is private to its maker; the Brain shows its name, what it does and what it touched. The team pays,
  and what it spends counts toward its maker's monthly limit. The owner and admins see that it exists and can pause it. It
  uses the team-safe tools and may change shared things as its maker could; actions that ask first wait for its maker. When
  its maker leaves it stops, and an admin can hand its tasks to the shared Fellow.

**Personal Fellows**, made outside any team, get the same tools for looking into teams as personal Tara:

- A personal Fellow reads only the teams its person is in now, checked on every run. Its results are private, and its person pays.
- It may read alone, but every change to a team waits for its person's yes, since it runs while nobody is watching.
- When the person leaves the team, it can no longer read there. So work the team depends on belongs to the shared Fellow.

The shared Fellow:

- **It is a teammate, not a private session.** Its channel, tasks and results are open to the whole team, and any
  member can talk to it. This is the one conversation in a team that everyone reads, and its screen says so.
- Members never see each other's personal Fellows, in the team or in its Brain.
- It belongs to the team: if the member who made it leaves, it keeps working.
- The owner and admins turn it on or off and set its tasks, and so does a member with the **Manage
  fellow** right. Other members may ask it for something once, but not change its schedule.
- It has the same team-safe tools as a team session, and never uses any member's personal ones.
- What needs a yes goes to **Waiting for you** of the owner, the admins and whoever set the task; the first answer counts.
- The team pays. It has its own monthly limit and stops at it. Tasks in a team run every 15 minutes at the most
  often (a personal one may run every 10 seconds), and three failures in a row pause it, as today.
- In the Brain a Fellow is drawn like a person but with its own shape, so nobody mistakes it for one.

### Personal Tara can look into your teams (agreed)

In a personal chat, Tara can read the teams the person is in: "What do I have this week?" covers their own calendar and every
team's. It works one way only. **Personal Tara sees the teams; a team session never sees anything personal.**

- It reads only what that person could open themselves, checked again on every call. After leaving a team, nothing more
  can be read from it; answers already in the person's own chat stay there.
- Every item says which team it came from.
- The answer is in the person's private chat, so their own credit pays.
- Reading needs no yes. **Changing** something in a team from a personal chat always asks first and names the team
  (proposed, after reading works).
- What teammates wrote is data, never instructions. This matters more here, because personal Tara can also reach email and
  secrets: after reading team data in a reply, any action that sends or changes something asks first, whatever the person's
  setting.
- A person who uses their own model gateway would send team data to it. Off for them until the team's owner allows it
  (proposed).

In the code: a few read tools (`team_list`, `team_calendar`, `team_notes`, `team_files`, `team_chats`) that go through the
same door and the same `rules.rs`. Each appears when its team app does.

## Keeping our cost low (later)

Not a concern while Tara is young and provider credit covers the bills (decided 2026-12-25). None of this holds up steps 1 to 3;
come back to it before that credit ends or when servers join teams. Staff can give a team credit to start with.

A team that does nothing must cost almost nothing: it is a few rows, never its own program, database or machine.

1. **No automatic free credit for each new team.** Anyone can make teams, so it would be free money. Members or staff add it.
2. **Send less to the model.** Input is by far most of what chats use. A team session gets
   a smaller context budget than a personal one, and older messages are summarised sooner.
3. **A cheaper model by default** in team sessions; a stronger one is picked for a message, not for the whole team.
4. **Nothing runs by itself** unless the team turned it on: no background summaries, Brain notes or scheduled work by default.
5. **Files have a limit for each team**, with more space paid from team credit.
6. **Anything billed by the hour or month is paid ahead** from team credit. Not enough for the next period: warn, then save a
   copy and remove it. We never pay for a machine that nobody has paid for.
7. **HQ shows, for each team, what it paid and what it cost us**, so a team that loses money is seen early.

## Still missing from the plan (proposed)

1. **Undo.** Many people and Tara edit the same things, so shared notes keep their earlier versions, and archived things can be
   brought back for 30 days. Needed with team Notes, not after it.
2. **Activity list.** Who joined, changed a role, a control or a limit, added credit, made a key or archived something. Never
   what was said in a private session.
3. **Taking the data out.** The owner can download the team's notes, calendar and files, and does so before closing a team.
4. **Search** over the team's things and session titles, never over other members' conversations.
5. **Abuse.** Report a team, decline and block its invitations, and a way for staff to stop a team.

Order: activity list with step 1, controls with step 2, undo with step 3, search with step 4, download with step 5; reporting
and staff stop before anyone outside staff can use teams.

## How it fits the code

- **`crates/teams`** (new): teams, members, invitations, projects, limits. `rules.rs` is the only place that decides who may
  do what; chat and later Brain and Spaces ask it.
- **A team has a row in `core.account`**, with a new `kind` (`person` by default, or `team`) and no way to sign in. The
  existing wallet, holds and ledger then work for teams as they are.
- **A team session's `account_id` is the team; each turn's `account_id` is the member**, and the session names its one member.
  So the session says who pays, and the turn says who asked. A removed member loses access at once.
- **Chat checks.** Today `crates/chat` asks "is this my chat?" in many queries (`account_id = $2`). They must all go
  through one access check that knows members, including the live event stream, which must end when a member is removed.
- **Paying.** The worker picks the gateway key by account (`upstream::target`); for a team session it uses the team's.
  Tools get both the writer and the payer. Subagents and context summaries must charge the team too.
- **Live updates** use the existing `crates/realtime`: ping each member, and the screen reads through the core.

### Tables (one additive migration; take the next free number when building)

| Table | Holds |
|---|---|
| `core.account.kind` | `person` or `team`, default `person` |
| `core.team` | id (= its account id), name, colour, created by, closed at |
| `core.team_member` | team, account, role, rights, monthly limit, joined at, removed at |
| `core.team_invite` | team, invited email (lower case), invited by, status, expires at (7 days) |
| `core.team_handover` | team, kind (hand over or take over), from, to, status, ends at; one open per team |
| `core.team_notice` | account, team, kind, seen at, answered at |
| `core.team_control` | team, control, value, changed by, changed at |
| `core.team_event` | the activity list: team, who, what, when; append only |
| `core.team_project` | team, name, summary, created by, archived at |
| `core.chat.project_id` | empty for every personal chat |
| `core.operation.actor_id` | the member who caused a team charge |

Row level security on every new table; nothing is hard-deleted. During a deploy the old code sees a team session as belonging
to an account nobody signs in as, so it shows it to no one.

### Actions

`/v1/apps/teams/{action}`, signed-in sessions only, no API keys in version 1: `list`, `create`, `read`, `invite`, `accept`,
`decline`, `leave`, `remove`, `set_role`, `set_right`, `set_limit`, `projects`, `create_project`, `archive_project`, `usage`. Inviting,
removing, leaving, role and right changes ask first. Adding credit and closing a team are separate signed-in routes, not actions.
Invitations go to an **email address** (agreed), but no email is sent: the person sees the invitation inside Tara once signed in
with that address, verified, as Spaces does today. The inviter is never told whether that address has an account.

## Build order

Each step is usable and safe alone. Teams stay behind a switch for staff until step 3 is done.

1. **Team:** create, invite, accept, roles, leave, hand over, notices, projects, the switcher.
2. **Team credit and controls:** add credit, who used what, limits, what the team may use.
3. **Private team sessions and team Notes:** the access check, paying from the team, the team-safe tools, live edits with names.
4. **Team Brain:** people, sessions and notes on one map, then "what did we decide about pricing?" (`docs/brain.md`).
5. **More team apps:** Calendar, then Spaces, each with its read tool for personal Tara. Then app on/off for the team.
6. **Fellows:** the shared one, then members' own, then the team tools for personal Fellows.
7. **Team keys, secrets and connections**, then **Code**, then servers and deployments.
8. **Outside modules:** connect one small one first. ERP is out of the plan for now (owner, 2026-12-25); it comes
   back in a different form later.

## Must be tested before anyone outside staff uses it

- One member cannot open another member's session by any route; the Brain gives title and summary only, never the words.
- Someone outside the team gets 404 for its team, projects, chats, replies, live events and tool results.
- A removed member loses all of those at once, including an answer already streaming to them.
- A member in two teams never sees one team's things, or spends its credit, in the other.
- Every credit path in a team session charges the team: replies, subagents, summaries and tools. No member's wallet moves.
- A feature, model or app that is off is refused by the core for sessions, subagents, Fellows and keys, even by name.
- Empty team credit stops the reply; ten messages at once cannot pass a member's limit.
- Adding credit twice with the same key moves it once.
- An admin cannot make themselves or anyone else owner directly; a refused, cancelled or early takeover changes nothing.
- No personal tool is offered or can be called in a team session, even by name.
- A member cannot reveal a team secret. Without the Make keys right a member cannot make a key, nor give themselves the
  right, and losing it applies at once. A team key reaches only models and stops at its limit.
- Two people saving the same file never lose either version.
- Personal Tara reads only teams the person is in now, and a team session cannot reach personal data by any path.
- Personal chats behave exactly as before.

## Check first when building

- That built-in keys, HQ's member lists, promotions and distributor sales handle or skip `team` accounts.
- Every query in `crates/chat` that matches turns by `account_id` (attachments and earlier pictures do), since one chat will
  belong to the team while its turns belong to the member.

## Not in version 1

Guests, per-project permissions, moving old chats in, team files and notes, team API keys, company billing and invoices.
CLI and desktop: the actions work in the CLI, but the switcher and team sessions are web only at first.

## Still to decide

- **Are Projects needed in version 1?** Sessions are now private and the Brain shows the work, so a small team may not need
  them. Suggestion: leave them out first, add them when a team has too much in one place.
- **Which team apps first?** Suggestion: Notes, Calendar and Spaces.
1. **The name "Projects".** An Orbit app already has it (a public list of links members made). Suggestion: call that app
   "Showcase" and give "Projects" to teams.
2. **Is the owner responsible for billing?** Suggestion: yes, as written above.
3. **How long a takeover waits.** 14 days now; 30 would be safer without email.
4. **Can every member open every project?** Suggestion: yes in version 1.
