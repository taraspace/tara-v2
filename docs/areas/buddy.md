# Buddy

`crates/buddy` (`0089_buddy.sql`: `core.buddy`, `core.buddy_item`), `/v1/buddy`. The little one on the message box brings
what needs the person, one thing at a time, and sleeps when nothing does. Taraspace has no other notifications. Why it is
like this, and the steps after these two: `docs/buddy.md`.

**Who has it.** Everyone, the whale unless they choose another; "Nobody" in Settings, Appearance turns it off. `BUDDY=staff`
(active staff only) or `BUDDY=off` closes it (`Open`): `GET /v1/buddy` then says `{"open": false}` and the rest answer 404.
Signed-in sessions only: no API key, no Tara tool.

**It reads and keeps no copies.** Each source in `sources.rs` says what is waiting now, so something answered elsewhere goes
away by itself. If a source cannot be read the whole answer fails, and the buddy says it cannot reach Taraspace; it must
never look asleep by mistake.

| Route | |
|---|---|
| `GET /v1/buddy?chat=&source=&item=` | `next` (or nothing), one put-off `later`, `held` (the one being answered, as it is now), stars. `chat` is open in front of them, so its own questions are left out |
| `POST /v1/buddy/later`, `/done` | Put off for 2 hours; a star. Only for what is, or was, theirs; `done` is 409 while it still waits |
| `PUT /v1/buddy/look` | Which buddy, its name, what it throws, and the apps it leaves alone (`quiet`) |
| `GET /v1/buddy/sky` | Every star, for the album |

- **Order:** what expires within an hour, people, Tara and Fellows, strangers. Fixed rules, no AI.
- **Messages:** unread one-to-one conversations that are not muted or archived, and requests. Groups stay quiet until
  tagging is built. The item is `thread:newest message`, so a newer message is brought again after Later.
- **Tara:** open questions and approvals in personal chats, a Fellow's channel included; never a team's chat or a call on
  their computer. An approval is only pointed to: the yes is given in its chat, where the whole of it can be read.
- **What ended in the background** (`chat.md`): the reply Tara made by herself when a job ended, until its chat was looked at or
  "Got it" pressed. Source `chat`, item `job:<reply>`. One for a chat, its newest reply, and "Got it" reads the earlier ones too. Nothing
  while Tara still works there (she tries again, a job runs, a question waits) or once the person wrote in that chat again.
- **Fellows:** the newest update of each of their own Fellows, a failed run, and a Fellow that stopped itself; not while its
  page is open. Facts come from `tara_fellows::unseen`; Later and the star work as for the rest, and opening the page clears it.
- **It cannot answer.** A `Run` names one of the app's own actions, or the answer route of the chat; the web calls that.
- The tables hold no words anyone wrote. Logs have the account and the source.
- Pings: `{"kind":"ask"}` when a question opens or is answered and `{"kind":"job"}` when a background job begins, ends or was read (`crates/chat`), `{"kind":"buddy"}` after Later or a star.

## One door for Orbit apps

An app that needs the person goes through the buddy and in no other way: no badge, pop-up or sound of its own. To add one:
put its id in `NEEDS_THE_PERSON` (`services/core/src/apps.rs`; every other app is in `NEEDS_NOBODY`) and in `SOURCES`, write
its function in `sources.rs`, add its row to `BUDDY_SOURCES` (`apps/web/lib/buddy.ts`), ping the account when something
starts or stops waiting, and test that nobody else sees it. `scripts/app-lint.ts` fails when an app is in neither list. The
app gives facts and draws nothing; it cannot call itself urgent, only say when the answer stops mattering.

## On the web

- `buddy-host.tsx` (in the shell) asks again on a ping, when the tab is looked at, when a Later is over, and every 10 s
  while cut off. `stores/buddy-store.ts` holds the rest. All screens share one `/v1/live` connection (`lib/live.ts`).
- **On the empty page** it says who it is from, never what they wrote. **In a session** it only holds their picture, with
  no words, and nothing covers the work. While the person types or speaks it says nothing; with the microphone on it does
  not open.
- **Its ×** (on hover; on touch once it was touched or brings something) hides it: `buddyHidden` in the browser's appearance, not
  with the account. It comes back while something needs the person and goes again after. Closed while it brings something, that is put
  off like Later. Settings, Appearance keeps it on the box again; "Nobody" still means never. Gap: hidden, it does not say that Taraspace cannot be reached.
- The buddy sits on the message box alone, not the row with the Apps button, and steps aside while the `@` menu is open.
- `buddy-answer.tsx` takes the message box's place while someone is answered; the box for Tara stays mounted behind it with
  its words. Each conversation and question has its own draft. Speaking fills the answer in and never sends it.
- **Undo is five seconds before sending** (`UNDO_MS`), as nothing sent can be taken back. Leaving or hiding the page sends it.
  What could not be sent comes back with its words.
- Strangers and approvals: no words, no highlighted answer, and the keyboard starts on the question.
- **Stars are saved but not shown.** An answer still earns one in the core (`core.buddy_item`, `/v1/buddy/sky`); the drawing above the
  message box and its album were taken off the web on 2027-01-02, as nobody could tell what they meant.
- The choice of buddy is kept with the account and copied to the browser's appearance.

**Gaps:** CLI, desktop and Android have no buddy; groups, ready replies, updates of a team's Fellows, scheduled runs that ask, and push are later steps;
files cannot go with an answer; saying no to a stranger gives no star; drafts are gone after a reload.
