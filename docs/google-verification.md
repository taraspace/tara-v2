# Google's check of our connectors

What we tell Google so that anyone can connect their Google apps without a warning. The Google project is
`tara-connectors`; the forms are in its Google Auth Platform, Verification Center. Reasons go in the scope
justification boxes; the video goes on YouTube as Unlisted and its link in the video box.

Where it stands (2026-12-29): public ("In production"), name and logo verified, data access sent 2026-12-28 and under review; Google's first email asks for a reply. Until it
passes, people see a warning and 100 people at most may connect.

Before sending: the privacy page's "Google Services You Connect" is live; every AI provider that can get this data has
been checked not to train on it; the video is made on the live site.

**Kept from models that train:** an account that used Google data is refused every model marked `trains` and every gateway that is not ours
(`docs/areas/gateway-split.md`). A new AI provider that may get this data: read its terms, and tell Google.

**After it passes:** `gh variable set GOOGLE_CONNECTORS --env beta --body on`, then deploy. Until then only active staff see
these apps on the live site, which is where the video is filmed.

## What Tara does with it

TaraSpace is an AI workspace. A person chats with Tara, its assistant. In Connectors they may connect a Google app with
their own account, each app by itself. When they ask something that needs it, Tara calls Google's own MCP server for that
app and shows the answer in the chat. Tara asks for a yes before any change. Data is used only to answer that person:
never sold, never for ads, never to train general models. Sign-in keys are encrypted and deleted on Disconnect.

**For the form's "Additional info" box** (1,000 characters at most):

> TaraSpace's source code is public, so you can check everything we say: https://github.com/taraspace/tara-v2. SECURITY.md
> shows where each promise is kept in the code, and docs/google-verification.md explains every scope. Each Google app is
> connected separately and asks only for its own scopes. Tara calls Google's official Workspace MCP servers with the
> person's own sign-in, only to answer that person, and asks for approval before any change. Sign-in keys are encrypted
> and are deleted when the person disconnects. We do not sell Google user data, use it for ads, or use it to train
> generalized AI models. The app is at https://taraspace.space (Connectors). Our website sign-in uses a separate Google
> project, "taraspace".

## Reasons, scope by scope

All of these are the free review ("sensitive"):

- `calendar.events`: Tara shows a person's events when they ask ("What is on tomorrow?") and adds, moves or cancels an
  event they approve. `calendar.events.readonly` would not do: Tara could not create or change events.
- `documents`: Tara reads a document the person names, summarises it, and makes the edits they approve.
  `documents.readonly` would not allow edits, and `drive.file` covers only files made or picked with our app, while
  people paste the link of a document they already have.
- `spreadsheets`: Tara reads a sheet the person names, works out answers, and adds or changes rows they approve.
  `spreadsheets.readonly` would not allow changes, and `drive.file` would miss sheets they already have.
- `presentations`: Tara reads a deck the person names and edits or adds slides they approve. `presentations.readonly`
  would not allow edits, and `drive.file` would miss decks they already have.
- `tasks`: Tara lists a person's tasks and adds, changes or completes one they approve. `tasks.readonly` could only list.
- `contacts.readonly`: Tara looks up a person's own contact when asked ("What is Anna's email address?"). It is read
  only; there is no narrower scope for saved contacts.
- `directory.readonly`: the same lookup for colleagues in the person's Workspace directory. Read only.

**No review**: `calendar.calendarlist.readonly` (which calendars there are), `calendar.events.freebusy` (finding a free
hour), `userinfo.profile` (the person's own card in Contacts), `colaboratory`.

**Left out on purpose:** Gmail, Drive and Google Chat. Reading them is "restricted": an outside security check, paid, every
year. If they are wanted one day, their connectors and reasons are in the history of this file (2026-12-28).

## The video

In English, on taraspace.space, about 4 minutes. For **each** app: press Connect, show the whole Google page with
TaraSpace, the permissions and the address bar (with the client ID), allow, then use every permission once. Use a Google
account with made-up data only. The person at the keyboard signs in and allows; the rest can be driven and recorded.

| Scene | On screen | Voice |
|---|---|---|
| 1 | Home page, then the chat | This is TaraSpace, an AI workspace. You chat with Tara, and Tara helps you study, plan and work. In this video, we show how Tara uses Google apps, and why it needs each permission. |
| 2 | Connectors, Explore, Google | People choose which Google apps to connect. Each app is connected separately, with their own Google account. Nothing is connected until they press Connect. |
| 3 | Calendar: Google's page; ask for the week; add an event, press yes | First, Google Calendar. Google shows what TaraSpace is asking for, and the person decides. Now we ask what is on this week, and Tara reads the events. Then we ask for a new event. Tara shows the change first, and only makes it after we say yes. |
| 4 | Docs: Google's page; summarise a link; fix a line, press yes | Next, Google Docs. We paste the link of a document we already have. Tara reads it and gives a summary. Then we ask for a correction, and approve it. The document is updated. |
| 5 | Sheets: Google's page; a total; add a row, press yes | With Google Sheets, Tara reads the sheet and works out the total. We ask for a new row, approve it, and it appears in the spreadsheet. |
| 6 | Slides: Google's page; read a deck; add a slide, press yes | With Google Slides, Tara reads our presentation. We ask for a closing slide, approve it, and Tara adds it. |
| 7 | Tasks: Google's page; list; add one, press yes | With Google Tasks, Tara lists what is still open, and adds a new task after we approve. |
| 8 | Contacts: Google's page; find one | With Google Contacts, Tara only looks things up. Here it finds the email address of one contact. It cannot change contacts. |
| 9 | Disconnect; the privacy page's Google part | People can disconnect any app at any time, and Tara deletes the saved sign-in. We use Google data only to answer the person who asked. We never sell it, use it for ads, or use it to train general AI models. Thank you for reviewing TaraSpace. |
