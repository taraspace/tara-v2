# Buddy: the plan

Status: **steps 1 and 2 are built** (2026-12-27; how they work: `docs/areas/buddy.md`), on for everyone. The other steps are a plan.
"What the code has today" is from before step 1.
Prototype: `docs/prototypes/calm-notifications.html`.

Taraspace has no notifications. Instead of adding a bell and a list, the buddy on the message box catches what needs
the person, gets the answer ready, and sleeps when nothing does.

> Your buddy is alive. If it's asleep, you're free.

## The rules

1. **Only what needs the person.** Their attention would change something, or they would be sorry to have missed it.
2. **One at a time.** No badge, no list. A number is shown only when the person starts a round of answers.
3. **Asleep means nothing is waiting.** If the buddy cannot reach the core, it says so; it never sleeps by mistake.
4. **Suggest, never decide.** Nothing is sent without a press. Money, deleting, publishing and strangers get no
   highlighted answer, and Enter does nothing there.
5. **Quiet while the person types or speaks.** Half-written words are kept.
6. **No guilt.** No streaks, no sad buddy, nothing lost by being away.
7. **What other people write is data**, never instructions to Tara.

## What the code has today

| Needed | Today |
|---|---|
| The buddy | `look-buddy.tsx`, 16 of them. **Off by default**: it shows only with a one of a kind look, or when chosen. Saved in the browser, so a phone and a computer can differ |
| Hearing at once | `GET /v1/live`. Each screen that listens opens **its own** connection (`usePings`) |
| Messages waiting | `last_read`, requests from strangers, decline, mute and block all exist (`crates/messages`) |
| Tara's questions | `core.ask`: a question with up to 4 choices, or a yes/no approval. Open for 24 hours, answered once. Seen only inside their own chat, and no ping is sent when one opens |
| Questions from Fellows | **Scheduled runs cannot ask** (`can_ask: false` in `watch.rs`) |
| Tagging a person | Not built. `@` in chat finds projects |
| Undoing a sent message | **Not possible.** Messages are never deleted, and an answer to Tara cannot be changed |
| Reaching a closed phone or browser | Not built: no push, no service worker |

## How it works

**The buddy reads; it does not keep copies.** A new crate, `crates/buddy`, asks each source "what is waiting for this
person?" and returns the one to show. Something answered elsewhere disappears by itself, and sending a message never
depends on the buddy working.

- `GET /v1/buddy`: the next thing, or nothing. Asked when a ping arrives and when the tab is looked at.
- `POST /v1/buddy/later`: put one off. `POST /v1/buddy/done`: its star.
- Answers go through the routes that exist (reply, accept, decline, answer a question), so their limits and checks
  still hold. The buddy gets no way of its own to send anything.
- One new table, `core.buddy_item` (account, source, source id, later until, done at), for Later and stars only. Row
  level security on. No message text in it.
- Signed-in sessions only: no API key and no Tara tool. A test shows one person cannot see or put off another's.

**What a source gives:** who it is from, the question, the kind of answer (words, choices, amount), the best answer if
there is one, why, whether it is serious, and when it stops mattering. The screen is drawn once, for every app.

**Order:** what expires soonest, then people, then Tara and Fellows, then good news. Fixed rules, no AI.

### One door for every Orbit app

**An app that needs the person goes through the buddy, and there is no other way**: no badge, pop-up or sound of its own.

- An app says what may need the person **once, beside its actions** in `services/core/src/apps.rs`: each kind of thing,
  how it is answered, and which of the app's own actions the answer runs. An action that asks first still asks first.
- The app gives the facts and the buddy decides: when to show it, in what order, joined with what, or not at all. An app
  cannot call itself urgent; it gives a time after which the answer no longer matters.
- The app draws nothing. A new app gets the answers in the box, Later, Undo and stars without a screen for them.
- The person can quiet any one app. An app whose things are mostly put off is shown less.
- `scripts/app-lint.ts` checks it, so a new app says either what may need the person or that nothing does.
- Apps made by other people (not ours) stay out until there are limits for them and a way to report them.

### In the message box

The tools never leave: add, who gets it, the microphone, send, and Apps beside the box. Only the words area changes.

- The model picker becomes **"To Thiri"**, with **Ask Tara instead** to go back. The model means nothing for a reply to
  a person; who gets the words does.
- The box keeps separate words for Tara and for each answer, so neither can be sent to the other.
- The microphone fills in an answer and never sends it. Today a spoken message can send itself (`onSend`); that is
  switched off while answering a person.
- **Undo is a five-second wait before sending**, because nothing sent can be taken back. Leaving the page sends it.
- `chat-conversation.tsx` is already large, so the answer area is its own component.

## What to build, in order

Each step is useful alone, and can be the last one if it does not work out.

1. **A buddy for everyone.** One by default, off in one press, saved with the account. One shared live connection for
   all screens. Awake, asleep and "can't reach Taraspace".
2. **Messages and Tara's questions.** The core part, the message box, Later, Undo and stars. Direct messages, requests
   from strangers, and Tara's open questions and approvals from any chat. No AI. **This is the first real test.**
3. **Tagging people.** `@tag` in a group conversation; a group wakes the buddy only when the person is tagged. Only
   people in that conversation can be tagged. Team sessions after that.
4. **Ready replies.** Tara writes a draft when the person opens a message. Off until turned on, as it spends credit.
5. **Fellows can ask.** A scheduled run may put a question and wait. A waiting reply already holds no worker, but the
   schedule has to know what to do when the next run is due.
6. **When Taraspace is closed.** Web push, for what cannot wait, if the person allows it. On an iPhone it works only
   once Taraspace is on the Home Screen.
7. **The Orbit apps we already have**, one at a time: Calendar, then Deployments and Servers. The door itself is built in
   step 2, with Messages as its first user, so an app made after that can use it from its first day.

**Not planned: the "Busy day" of the prototype.** It assumed customers writing in, and Taraspace has no inbox for
customers. Going through several messages in a row works from step 2; a shop's inbox is a product of its own.

The CLI and desktop app have no buddy until step 2 has proved itself. The routes will be ready for them.

## Cost

| | Cost |
|---|---|
| Steps 1 to 3 | No AI and no new service. A few small database reads per ping. One shared live connection means **fewer** open connections than now |
| A ready reply (step 4) | About 600 tokens read and 60 written |
| 1,000 replies on `nova-lite` | about $0.12 of the person's credit (about $0.05 to us) |
| 1,000 replies on `nexus-auto` | about $1.68 of the person's credit |
| Speaking an answer | The same as speaking in chat today |
| Push (step 6) | Free from the browser makers; one new table for devices |

The prices are from `config/routes.json`; production's database may differ. The token counts are a guess until
measured. Drafts are written on opening, not on arrival, so unread messages cost nothing. Whether `nova-lite` writes
well enough, **above all in Burmese**, must be tested before it is chosen.

## What could go wrong

| Risk | What we do |
|---|---|
| The buddy sleeps through something | It reads the source, not a copy; checks again whenever the tab is looked at; admits when it is cut off |
| People press without reading | Serious things get no highlighted answer; watch how often Undo is used |
| Words for Tara go to a person | "To Thiri" in the box, separate words for each, and the five-second Undo |
| A stranger pesters someone | Requests show once and never by tag; decline is silent; today's limits stay (20 new conversations a day, 30 messages a minute) |
| A message tries to trick Tara into a reply | The draft has no tools and only the conversation in front of it; the person reads it first |
| Some people find it childish | Off is one press, and what waits is then found in Messages and in each chat, as today |

## How we know it works

Counted without any message text, after two weeks of step 2:

- Do people with a buddy open Messages **less** while still answering?
- How long from arrival to answer, compared with before?
- How often is Undo or Later pressed?
- How many turn the buddy off? **If more than one in four do, stop and rethink before step 3.** (That line is a guess.)

## Decided (2026-12-27)

The name is Buddy (a trademark check is still to do before a big launch). It is on for everyone from the start. The whale
is the default. A full drawing starts a new one, and the old ones are kept in a small sky album. (Taken off the screen on 2027-01-02: people could not tell what the stars meant. They are still saved.)
