/** What Home offers to go back to: work Tara is doing, the next event, and the newest notes. */
import { callWords, type ChatJob } from "@tara/sdk";

import type { Item } from "@/lib/calendar/client";
import type { NoteSummary } from "@/lib/notes/client";
import { ago } from "@/lib/teams/words";

export type Going = { key: string; title: string; about: string; when: string } & ({ kind: "job"; chat: string } | { kind: "event" } | { kind: "note"; note: string });

const MOST = 3;
const MINUTE = 60_000, DAY = 86_400_000;
/** An older note is not something a person is in the middle of. */
const FRESH = 14 * DAY;

const wait = (ms: number) => {
  const minutes = Math.max(1, Math.round(ms / MINUTE));
  return minutes < 60 ? `${minutes} min` : `${Math.round(minutes / 60)} h`;
};

/** One of each kind first, then a second note if there is room. */
export function goingOn({ jobs, events, notes }: { jobs: ChatJob[]; events: Item[]; notes: NoteSummary[] }, now: number): Going[] {
  const running = jobs.filter((job) => job.status === "running").sort((a, b) => Date.parse(b.started_at) - Date.parse(a.started_at));
  const next = events
    .filter((item) => item.status === "confirmed" && (item.mine || item.response === "accepted") && Date.parse(item.endsAt) > now && Date.parse(item.startsAt) < now + DAY)
    .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))[0];
  const recent = notes.filter((note) => !note.archived && now - Date.parse(note.updatedAt) < FRESH).sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  const found: Going[] = [];
  if (running[0]) found.push({
    kind: "job", key: `job:${running[0].id}`, chat: running[0].chat, title: running[0].title || "A chat with Tara",
    about: running.length > 1 ? `Tara is working on ${running.length} things` : `Tara is working: ${callWords(running[0].tool, running[0].arguments).label}`,
    when: wait(now - Date.parse(running[0].started_at)),
  });
  if (next) {
    const until = Date.parse(next.startsAt) - now;
    found.push({
      kind: "event", key: `event:${next.id}`, title: next.title || "An event", about: until > 0 ? `Starts in ${wait(until)}` : "Happening now",
      when: new Date(next.startsAt).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }),
    });
  }
  for (const note of recent.slice(0, 2)) found.push({ kind: "note", key: `note:${note.id}`, note: note.id, title: note.title || "Untitled note", about: note.preview || "Note", when: ago(note.updatedAt, now) });
  return found.slice(0, MOST);
}
