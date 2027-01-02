/** How the sidebar lays out a person's sessions: the pinned ones, then by day. */
import type { ChatJob, ChatSummary } from "@tara/sdk";

/** What goes on in one session: a reply, and things that run in the background. */
export type Work = { reply: boolean; jobs: string[] };
/** `ids` are sessions, in the order they are shown. */
export type Group = { name: string; ids: string[] };

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;

/** By session, what Tara works on. One that waits for the person is not being worked on. */
export function workNow(sessions: ChatSummary[], jobs: ChatJob[]): Map<string, Work> {
  const works = new Map<string, Work>();
  for (const session of sessions) {
    const running = jobs.filter((job) => job.chat === session.id && job.status === "running").map((job) => job.id);
    const reply = session.working && !session.asking;
    if (reply || running.length) works.set(session.id, { reply, jobs: running });
  }
  return works;
}

const midnight = (at: number) => new Date(at).setHours(0, 0, 0, 0);

const GROUPS = ["Pinned", "Today", "Yesterday", "Last 7 days", "Older"];

/** Groups with nothing in them are left out. */
export function groupSessions(sessions: ChatSummary[], now: number): Group[] {
  const today = midnight(now);
  // Noon the day before, so a day of 23 or 25 hours changes nothing.
  const yesterday = midnight(today - DAY / 2), week = midnight(today - 7 * DAY + DAY / 2);
  const ids: string[][] = GROUPS.map(() => []);
  for (const session of sessions) {
    const at = Date.parse(session.updated_at);
    ids[session.pinned ? 0 : !(at < today) ? 1 : at >= yesterday ? 2 : at >= week ? 3 : 4].push(session.id);
  }
  return GROUPS.map((name, index) => ({ name, ids: ids[index] })).filter((group) => group.ids.length);
}

/**
 * The layout as it was, without what is gone. What is new goes into its group, before the first one older than it: a
 * new session on top, one from a further page below what is there. Nothing else changes place.
 */
export function holdGroups(before: Group[], sessions: ChatSummary[], now: number): Group[] {
  const byId = new Map(sessions.map((session) => [session.id, session]));
  const placed = new Set(before.flatMap((group) => group.ids));
  const kept = before.map((group) => ({ ...group, ids: group.ids.filter((id) => byId.has(id)) }));
  for (const fresh of groupSessions(sessions.filter((session) => !placed.has(session.id)), now)) {
    const held = kept.find((group) => group.name === fresh.name);
    if (!held) {
      const at = kept.findIndex((group) => GROUPS.indexOf(group.name) > GROUPS.indexOf(fresh.name));
      kept.splice(at < 0 ? kept.length : at, 0, fresh);
      continue;
    }
    for (const id of fresh.ids) {
      const at = held.ids.findIndex((other) => byId.get(other)!.updated_at < byId.get(id)!.updated_at);
      held.ids.splice(at < 0 ? held.ids.length : at, 0, id);
    }
  }
  return kept.filter((group) => group.ids.length);
}
