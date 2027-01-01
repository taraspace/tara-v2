/** The session list held a page at a time: how what the server sends is joined to what is already here. */
import type { ChatPage, ChatSummary } from "@tara/sdk";

export const PAGE = 30;

/** The server's order. */
const newestFirst = (a: ChatSummary, b: ChatSummary) => b.updated_at.localeCompare(a.updated_at) || b.id.localeCompare(a.id);

/** One of each, in order. Of two with an id, the later one given wins. */
const joined = (...lists: ChatSummary[][]) => [...new Map(lists.flat().map((session) => [session.id, session])).values()].sort(newestFirst);

/**
 * The first page, read again, over what is loaded. Down to the page's last session it is the whole truth: what is not
 * there is gone. Older ones stay as they were, at rest (the page names every session being worked on or asking).
 * `more` is the cursor of the next page not loaded yet.
 */
export function mergeFirstPage(before: ChatSummary[], more: string | null, page: ChatPage): { sessions: ChatSummary[]; more: string | null } {
  const head = joined(page.also ?? [], page.chats);
  const next = page.next ?? null;
  const edge = page.chats.at(-1);
  // No further page, or the page ends in one never seen: more came than it holds, so what lies between is unknown.
  if (!next || !edge || !before.some((session) => session.id === edge.id)) return { sessions: head, more: next };
  const there = new Set(head.map((session) => session.id));
  // A pinned one not named any more was unpinned or deleted elsewhere.
  const older = before.filter((session) => !session.pinned && !there.has(session.id) && newestFirst(session, edge) > 0)
    .map((session) => (session.working || session.asking ? { ...session, working: false, asking: false, work: null } : session));
  return { sessions: joined(head, older), more: older.length ? more : next };
}

/** A further page joins what is loaded. */
export const mergeNextPage = (before: ChatSummary[], chats: ChatSummary[]) => joined(before, chats);
