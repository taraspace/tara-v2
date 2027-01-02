/** Messages and People are core apps (`crates/messages`, `crates/people`): the screen runs their actions. */
import { appsClient as apps } from "@/lib/orbit/apps-client";

export type Person = { id: string; name: string; image: string | null; handle: string | null };
export type Listed = Person & { about: string };
export type Folder = "inbox" | "requests" | "archived";
export type Thread = {
  id: string;
  kind: string;
  title: string;
  people: Person[];
  last: { body: string; mine: boolean; at: string } | null;
  unread: boolean;
  status: string;
  muted: boolean;
  archived: boolean;
};
export type Message = { id: number; author: string; mine: boolean; body: string; at: string };
export type Conversation = { thread: Thread; messages: Message[]; more: boolean; canSend: boolean; blockedByMe: boolean };
export type Inbox = { threads: Thread[]; unread: { inbox: number; requests: number } };
export type Profile = {
  profile: { name: string | null; handle: string | null; about: string; listed: boolean };
  blocked: Person[];
};
export type Act = "accept" | "decline" | "archive" | "unarchive" | "mute" | "unmute";

async function run<T>(app: "messages" | "people", action: string, args: Record<string, unknown>, options?: { yes?: boolean; key?: string }) {
  return (await apps.run(app, action, args, options)).result as T;
}

/** Pressing a button is the person's yes. */
const yes = { yes: true };

export const messagesClient = {
  list: (folder: Folder) => run<Inbox>("messages", "list", { folder }),
  read: (threadId: string, before?: number) => run<Conversation>("messages", "read", before ? { threadId, before } : { threadId }),
  /** `key` is kept until the send is known to have worked, so a second try sends nothing twice. */
  send: (to: string[], subject: string, body: string, key: string) => run<{ threadId: string }>("messages", "send", { to, subject, body }, { yes: true, key }),
  reply: (threadId: string, body: string, key: string) => run<{ threadId: string }>("messages", "reply", { threadId, body }, { yes: true, key }),
  markRead: (threadId: string) => run<unknown>("messages", "mark-read", { threadId }),
  update: (threadId: string, action: Act) => run<unknown>("messages", "update", { threadId, action }, yes),
  report: (threadId: string, block: boolean) => run<unknown>("messages", "report", { threadId, block }, yes),
  me: () => run<Profile>("people", "me", {}),
  save: (change: { handle?: string; about?: string; listed?: boolean }) => run<Profile>("people", "save", change, yes),
  find: async (query: string) => (await run<{ people: Listed[] }>("people", "find", { query })).people,
  block: (person: string, blocked: boolean) => run<unknown>("people", "block", { person, blocked }, yes),
};

/** Tara's tools after which an open list or conversation is out of date. */
export const changesMessages = (tool: string) =>
  tool === "send_message" || tool === "reply_message" || tool === "update_conversation" || tool === "report_conversation" || tool === "block_person";

/** A time today, otherwise the day. */
export function when(at: string, now = new Date()) {
  const date = new Date(at);
  return date.toDateString() === now.toDateString()
    ? date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
    : date.toLocaleDateString([], { month: "short", day: "numeric", ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) });
}
