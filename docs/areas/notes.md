# Notes

`/v1/apps/notes` (`crates/notes`); signed in only. A note is the person's own Markdown page; anyone else gets 404.
Writing one needs no yes (nobody else reads it), changing or archiving one does, and nothing is deleted. 100 new
notes a person a day, 40,000 characters each. Any app can read a note later. Tara writes one only when
asked to save something, or for the report of a research job, and then replies in 2 to 4 lines without repeating it
(`BRIEF` in `services/core/src/chat_tools.rs`): text saved and also said is paid for twice. That is told to the model,
not enforced in code. Gap: team chats have their own brief, without this rule.
On the web it is an Orbit app (`apps/web/components/panel/notes-app.tsx`); signed out, one note stays in
that browser, and it is moved to the account only when the person presses the button. Gap: no desktop screen.
