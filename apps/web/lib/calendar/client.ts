/** Calendar is a core app (`crates/calendar`): the screen runs its actions. */
import { appsClient as apps } from "@/lib/orbit/apps-client";

export type Response = "pending" | "accepted" | "declined";
export type Guest = { id: string; name: string; image: string | null; handle: string | null; response: Response };
/** An event, or a booking made on a booking page. */
export type Item = {
  id: string;
  source: "event" | "booking";
  title: string;
  notes: string;
  startsAt: string;
  endsAt: string;
  status: "confirmed" | "cancelled";
  mine: boolean;
  response: Response | null;
  organizer: string;
  guests: Guest[];
};
export type Task = {
  id: string;
  title: string;
  notes: string;
  status: "todo" | "done" | "archived";
  dueOn: string | null;
  scheduledAt: string | null;
  endsAt: string | null;
  minutes: number;
  doneAt: string | null;
};
export type Block = { taskId: string; title: string; minutes: number; startsAt: string; endsAt: string };
export type Proposal = { proposal: Block[]; notPlaced: { taskId: string; title: string; minutes: number }[] };

export type EventFields = { title: string; startsAt: string; minutes: number; notes: string; guests?: string[] };
/** An empty `dueOn` or `scheduledAt` clears it. */
export type TaskFields = { title?: string; notes?: string; status?: Task["status"]; dueOn?: string; scheduledAt?: string; minutes?: number };

async function run<T>(action: string, args: Record<string, unknown>, options?: { yes?: boolean; key?: string }) {
  return (await apps.run("calendar", action, args, options)).result as T;
}

/** Pressing a button is the person's yes. */
const yes = { yes: true };

export const calendarClient = {
  feed: (from: Date, to: Date) => run<{ items: Item[]; requests: Item[] }>("list", { from: from.toISOString(), to: to.toISOString() }),
  tasks: async (from: Date, to: Date) => (await run<{ tasks: Task[] }>("tasks", { from: from.toISOString(), to: to.toISOString() })).tasks,
  archived: async () => (await run<{ tasks: Task[] }>("tasks", { archived: true })).tasks,
  /** `key` is kept until the save is known to have worked, so a second try makes nothing twice. */
  createEvent: (fields: EventFields, key: string) => run<unknown>("create", { ...fields }, { yes: true, key }),
  updateEvent: (eventId: string, fields: Partial<EventFields>) => run<unknown>("update", { eventId, ...fields }, yes),
  answer: (eventId: string, answer: "accept" | "decline" | "cancel" | "restore") => run<unknown>("answer", { eventId, answer }, yes),
  addTask: (fields: TaskFields & { title: string }, key: string) => run<unknown>("add", { ...fields }, { yes: true, key }),
  updateTask: (taskId: string, fields: TaskFields) => run<unknown>("update-task", { taskId, ...fields }, yes),
  plan: (day: string, timezone: string) => run<Proposal>("plan", { day, timezone }),
  schedule: (blocks: Block[]) => run<unknown>("schedule", { blocks: blocks.map(({ taskId, startsAt, minutes }) => ({ taskId, startsAt, minutes })) }, yes),
};

/** Tara's tools after which an open calendar is out of date. */
export const changesCalendar = (tool: string) =>
  tool === "create_event" || tool === "update_event" || tool === "answer_event" || tool === "add_task" || tool === "update_task" || tool === "schedule_tasks";

/** "alice, @bob" as handles. */
export const handles = (text: string) => [...new Set(text.split(/[\s,]+/).map((part) => part.replace(/^@/, "").toLowerCase()).filter(Boolean))];
