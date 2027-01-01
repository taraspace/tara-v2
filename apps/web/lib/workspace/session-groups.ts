/** How the sidebar lays out a person's sessions: what Tara works on now, then the pinned ones, then by day. */
import { callWords, type ChatJob, type ChatSummary } from "@tara/sdk";

/** One thing being worked on: a reply, or something that runs in the background. */
export type Work = { key: string; chat: string; title: string; step: string; since: number; job?: string };
/** `ids` are sessions, in the order they are shown. */
export type Group = { name: string; ids: string[] };

/** `web_search` as a person would read it: "Web search". */
const said = (label: string) => { const words = label.replace(/[_.]+/g, " ").trim(); return words.charAt(0).toUpperCase() + words.slice(1); };

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;

/** A session that waits for the person is not being worked on: it keeps its row, and the buddy brings it. */
export function workNow(sessions: ChatSummary[], jobs: ChatJob[]): Work[] {
  const titles = new Map(sessions.map((session) => [session.id, session.title]));
  const replies = sessions.filter((session) => session.working && !session.asking).map((session): Work => ({
    key: session.id, chat: session.id, title: session.title,
    step: session.work?.doing ? said(callWords(session.work.doing).label) : "Thinking",
    since: Date.parse(session.work?.since ?? session.updated_at),
  }));
  // Only of sessions listed here: another team's, or a Fellow's, is shown where it belongs.
  const running = jobs.filter((job) => job.status === "running" && titles.has(job.chat)).map((job): Work => ({
    key: `job:${job.id}`, chat: job.chat, title: titles.get(job.chat)!, job: job.id,
    step: `${said(callWords(job.tool, job.arguments).label)}, in the background`, since: Date.parse(job.started_at),
  }));
  return [...replies, ...running].sort((a, b) => b.since - a.since || a.key.localeCompare(b.key));
}

/** How something that left `workNow` ended, or null when there is nothing to say: it was stopped, or waits for the person. */
export function endOf(work: Work, sessions: ChatSummary[], jobs: ChatJob[]): "done" | "failed" | null {
  const session = sessions.find((one) => one.id === work.chat);
  if (!session || session.asking) return null;
  if (!work.job) return session.failed ? "failed" : "done";
  const status = jobs.find((one) => one.id === work.job)?.status;
  return status === "done" ? "done" : status === "failed" || status === "interrupted" ? "failed" : null;
}

const midnight = (at: number) => new Date(at).setHours(0, 0, 0, 0);

const GROUPS = ["Pinned", "Today", "Yesterday", "Last 7 days", "Older"];

/** `away` are shown elsewhere. Groups with nothing in them are left out. */
export function groupSessions(sessions: ChatSummary[], away: ReadonlySet<string>, now: number): Group[] {
  const today = midnight(now);
  // Noon the day before, so a day of 23 or 25 hours changes nothing.
  const yesterday = midnight(today - DAY / 2), week = midnight(today - 7 * DAY + DAY / 2);
  const ids: string[][] = GROUPS.map(() => []);
  for (const session of sessions) {
    if (away.has(session.id)) continue;
    const at = Date.parse(session.updated_at);
    ids[session.pinned ? 0 : !(at < today) ? 1 : at >= yesterday ? 2 : at >= week ? 3 : 4].push(session.id);
  }
  return GROUPS.map((name, index) => ({ name, ids: ids[index] })).filter((group) => group.ids.length);
}

/**
 * The layout as it was, without what is gone. What is new goes into its group, before the first one older than it: a
 * new session on top, one from a further page below what is there. Nothing else changes place.
 */
export function holdGroups(before: Group[], sessions: ChatSummary[], away: ReadonlySet<string>, now: number): Group[] {
  const byId = new Map(sessions.map((session) => [session.id, session]));
  const placed = new Set(before.flatMap((group) => group.ids));
  const kept = before.map((group) => ({ ...group, ids: group.ids.filter((id) => byId.has(id)) }));
  for (const fresh of groupSessions(sessions.filter((session) => !placed.has(session.id)), away, now)) {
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

/** How long ago, in the least room: "now", "12m", "3h", "4d", then the date. */
export function shortAgo(iso: string, now: number): string {
  const gone = now - Date.parse(iso);
  if (Number.isNaN(gone)) return "";
  if (gone < MINUTE) return "now";
  if (gone < HOUR) return `${Math.floor(gone / MINUTE)}m`;
  if (gone < DAY) return `${Math.floor(gone / HOUR)}h`;
  if (gone < 7 * DAY) return `${Math.floor(gone / DAY)}d`;
  return new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

/** A running clock: 0:42, 12:08, 1:02:03. */
export function clock(ms: number): string {
  const all = Math.max(0, Math.floor(ms / 1000)) || 0;
  const two = (value: number) => String(value).padStart(2, "0");
  const [hours, minutes, seconds] = [Math.floor(all / 3600), Math.floor(all / 60) % 60, all % 60];
  return hours ? `${hours}:${two(minutes)}:${two(seconds)}` : `${minutes}:${two(seconds)}`;
}
