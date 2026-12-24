# React profile: sidebar, Orbit and chat (2026-12-25)

The code before any fix was `131e427` (#161), measured on the live site and on a local `next dev`. All six problems were
fixed the same day; the numbers after are next, and everything from "Summary" on describes the code before.

## After the fixes

Same laptop, same made-up data, same method. **Local development build, not yet measured live.**

| # | What | Before | After |
|---|---|---|---|
| 1 | Sign-in token requests | one for almost every call | 1 for 25 calls (real local account, a page load and a chat) |
| 2 | One key press, 200 messages (middle) | 72 ms, 1,980 components | 4 ms, 48 components |
| 2 | One key press, 10 messages (middle) | 10 ms, 175 components | 4 ms, 48 components |
| 3 | Sidebar refresh, nothing new, 123 sessions | 51 to 94 ms, 1,365 components | 3 ms, 26 components |
| 4 | Slowest update in a 13 s reply, 200 messages | 209 ms | 5.5 ms |
| 5 | JavaScript for `/chat`, uncompressed | 1,744 KB | 1,154 KB |
| 6 | Dragging Orbit's edge, 10 apps open (middle) | 17 ms | 2.4 ms |
| | Opening a chat of 200 messages, longest update | 1,181 ms | 674 ms |

- 5: the earlier build was made on 2026-12-24, before #161. Other pages grew by about 40 KB between the two builds
  (`/login` 665 to 703 KB); how much of that is #161 and how much is these fixes was not separated.
- An Orbit app's code now downloads the first time it is opened, so that first opening waits for the network.
- Still slow: opening a very long chat, because every message is drawn at once.

## Summary, worst first

| # | Problem | Measured | Where |
|---|---|---|---|
| 1 | Sign-in token requests wait in a line, one at a time | 8 at once: 1.9 s, against 0.25 s with `no-store`. One chat with pictures: the last of 16 or more took 4.8 s | `apps/web/lib/core.ts:15` |
| 2 | Every key press in the message box redraws every message | Live: 2 ms per key in an empty chat, 10 ms with 7 message blocks. Local, 200 messages: 72 ms | `components/chat/chat-conversation.tsx` |
| 3 | The sidebar redraws every row even when nothing changed | Local, 123 sessions: 1,365 component redraws, 51 to 94 ms each time, every 3 s while Tara works | `stores/workspace-store.ts` (`refresh`, `patch`), `session-list.tsx` |
| 4 | While Tara replies, the whole chat is read and redrawn about every 5 s | Local, 200 messages: 119 to 209 ms each time | `stores/workspace-store.ts` (`follow`, `load`) |
| 5 | Almost every Orbit app downloads with the chat page | One 639 KB file (189 KB compressed) of 1,816 KB | static imports in `components/panel/right-panel.tsx` |
| 6 | Hidden Orbit apps redraw with the panel; the calendar's month grid costs most | Local drag, per move: 4 ms with 0 or 1 app, 14 ms with 5, 17 ms with 10 | `right-panel.tsx`, `Month` in `calendar-app.tsx` |

The first is network, not React, but it is the largest delay a person waits for.

## How it was measured

- **Live** (taraspace.space, signed in, desktop Chrome 159, 16 threads): browser timing of requests, downloads and key
  handling. Nothing was sent to Tara. No chat text was recorded.
- **Local** (`next dev`, same laptop): React's commit hook was wrapped to count which components drew and for how
  long. Data was made up and every API call was answered inside the page: 123 sessions (the same number as the live
  account), chats of 10, 50 and 200 messages with Markdown, code and tables.
- **Local milliseconds are too high.** Development React does extra work. Use them to compare one row with another,
  not as what people feel. Redraw counts are more reliable, though development can inflate some.

## 1. Sign-in token requests queue (live)

Every core call first fetches `/api/auth/token`; the token lasts ten minutes but is not kept. Chrome makes
identical cacheable requests wait for each other, so they finish one round trip (about 220 ms) apart.

| 8 token requests at the same moment | All finished after |
|---|---|
| Same address, as the app does now | 1,892 ms and 1,885 ms |
| Same address, `cache: "no-store"` | 253 ms and 249 ms |
| A different address each | 248 ms and 255 ms |

What it does to people:

- **Opening `/chat`:** the page paints at about 0.3 s, but its data calls start one by one from 0.4 s to 2.8 s and
  finish at about 3.1 to 3.3 s (two warm reloads agreed).
- **Opening a chat with pictures:** 16 or more token requests started together; the last one finished 4.8 s later.
  The pictures wait behind them.

## 2. Typing redraws the whole chat

The message box and message list are one component, and the box's text is state in it. No message is memoised.

| Chat (local) | Components redrawn per key | Handler, middle | Handler, slowest 5% |
|---|---|---|---|
| 10 messages | 175 | 10 ms | 16 ms |
| 50 messages | 555 | 18 ms | 27 ms |
| 200 messages | 1,980 | 72 ms | 104 ms |

In the 200-message chat, 31 updates redrew `ThreadMessage` 6,200 times and `Button` 12,772 times. The Markdown itself
is not parsed again (Streamdown keeps its blocks); the cost is everything around it. A screen frame is 16 ms.

Live, the middle key press took 2.0 ms on the new-chat screen and 9.8 ms in a real chat with 7 message blocks and 54
folded steps.

## 3. The sidebar redraws all rows

- `refresh` always stores a new list, so an identical answer still redraws all 123 rows. It runs every 3 s while a
  reply is under way and each time the tab gets focus. Each chat read (`patch`) does it again.
- In a 13 s reply the sidebar redrew 7 times.
- Each row mounts its own dropdown menu. The menu parts are the most expensive in the list.
- Opening a chat also redraws every row, to move the highlight.
- Live, the sidebar is 1,000 of the page's 1,384 elements on the new-chat screen.

## 4. Replies: streaming is good, the re-read is not

- **Good:** a new piece of text redraws only the live reply: about 17 components, 3 to 4 ms, no slower as it grew to
  2,800 characters. The messages, box and sidebar are left alone.
- **Bad:** the chat is read again about every 5 s, and the answer is all new objects, so every message redraws
  (3,356 components with the sidebar). Three times in 13 s: 119, 209 and 178 ms. Each can show as a stutter.

## 5. Opening a chat (local)

| Messages | Longest single update |
|---|---|
| 10 | 129 ms (mostly the sidebar) |
| 50 | 356 ms |
| 200 | 1,181 ms (765 ms of it Markdown blocks) |

All messages are drawn at once; none wait until they are scrolled to.

## 6. Download size

| Page (local production build, 2026-12-24) | JavaScript, uncompressed |
|---|---|
| `/chat` | 1,743 KB |
| `/settings` | 948 KB |
| `/login` | 665 KB |

Live `/chat`: 32 files, 1,816 KB (591 KB compressed), plus 335 KB of CSS (54 KB compressed). The biggest file holds the
text of nearly every Orbit app, including the image editor, Reviews, ARGUS and the code editor's screen. On this laptop
it costs little: the longest load frame blocked for 36 ms.

## 7. Orbit

- **Opening an app** took 10 to 33 ms at most locally. Apps had no data, so this is their empty screen.
- **Dragging the edge** redraws the panel and every open app on each move (table above). `Month` alone took about 7 ms
  per move while hidden.
- **Live, home screen:** 12 ms per move in the middle, 21 ms for the slowest 5%. Fine.
- Orbit does not redraw the chat, and typing does not redraw Orbit.

## Not measured

- Phones and slow laptops, where 2 to 5 will be worse.
- Orbit apps full of real data, and drawing in the image editor.
- Very long chats on the live site, and memory over a long visit.
- The production cost of 3 and 4: they were only timed locally.

## The order suggested before the fixes

1. Share one token until shortly before it expires, and one request for it at a time. Clear it on sign-out.
2. Move the message box's text into its own component, and memoise a message.
3. Keep the old list, chat and message objects when a read brings nothing new; memoise a sidebar row and mount its
   menu only when opened.
4. Load each Orbit app when it is first opened.
5. Do not redraw hidden apps while dragging.

Measure again the same way after each one.
