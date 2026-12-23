# Notes

`/v1/apps/notes` (`crates/notes`); signed in only. A note is the person's own Markdown page; anyone else gets 404.
Writing one needs no yes (nobody else reads it), changing or archiving one does, and nothing is deleted. 100 new
notes a person a day, 40,000 characters each. It is where Tara puts the result of a longer job, so any app can read
it later. On the web it is an Orbit app (`apps/web/components/panel/notes-app.tsx`); signed out, one note stays in
that browser, and it is moved to the account only when the person presses the button. Gap: no desktop screen.
