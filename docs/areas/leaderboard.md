# Leaderboard

`/v1/apps/leaderboard` (`crates/leaderboard`); signed in only. Scores are counted from what is stored on each read,
not kept: a message to Tara is 1, a thing reviewed is 5, and they are not Tarapoints. Everyone active is ranked;
name, picture and handle show only for someone who turned it on (a handle also needs a listed profile), and not
across a block. Everyone else is "Member", with nothing that tells one from another. Nameless reviews are never
counted. On the web it is an Orbit app (`apps/web/components/panel/leaderboard-app.tsx`). Gaps: no meetings or
Space replies boards, no public page, no desktop screen, and nothing stops someone padding their message count.
