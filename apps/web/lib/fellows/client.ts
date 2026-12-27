import { createTaraApps } from "@tara/sdk";

import { authorization } from "@/lib/core";
import { teamsClient } from "@/lib/teams/client";
import { useWorkspaceStore } from "@/stores/workspace-store";

/** Fellows is a core app (`crates/fellows`): the sidebar runs its actions. */
const apps = createTaraApps({
  baseUrl: "",
  token: () => authorization().then(({ authorization }) => authorization.slice("Bearer ".length)),
});

export type FellowTaskSession = { id: string; title: string; turnId?: string | null; status?: string | null; run?: number | null; runAt?: string | null; finishedAt?: string | null; summary?: string | null };
export type TaskSessionMode = "fresh" | "continuous";
export type FellowTask = { id: string; chatId?: string | null; brief: string; schedule: unknown; sessionMode?: TaskSessionMode; mayAct?: boolean; enabled: boolean; pausedReason: string | null; nextRunAt: string | null; runs: number; lastRunAt?: string | null; sessions?: FellowTaskSession[]; sessionCount?: number };

/** How a task uses sessions: fresh keeps context small; continuous keeps one session for ongoing history. */
export const SESSION_MODES: readonly { value: TaskSessionMode; label: string; hint: string }[] = [
  { value: "fresh", label: "Fresh session each run", hint: "Small context; best for research, news, monitoring and heavy tasks." },
  { value: "continuous", label: "One continuous session", hint: "All runs share one session; best for short recurring tasks that need history." },
];
export const sessionModeLabel = (mode: TaskSessionMode | undefined) => SESSION_MODES.find((item) => item.value === (mode ?? "fresh"))?.label ?? "Fresh session each run";
export type Fellow = { id: string; name: string; brief: string; icon: string; model: string; enabled: boolean; pausedReason: string | null; nextRunAt: string | null; runs: number; maxPerDay: number; lastRunAt?: string | null; tasks: FellowTask[] };

/** What the create form offers; the core takes any schedule, this is the short way. */
export const EVERY = [
  { label: "Every 5 minutes", minutes: 5, rule: { kind: "every", seconds: 300 } },
  { label: "Every 15 minutes", minutes: 15, rule: { kind: "every", seconds: 900 } },
  { label: "Every hour", minutes: 60, rule: { kind: "every", seconds: 3600 } },
  { label: "Every day at 9:00", minutes: 1440, rule: { kind: "cron", pattern: "0 9 * * *" } },
  { label: "Weekdays at 9:00", minutes: 1440, rule: { kind: "cron", pattern: "0 9 * * 1-5" } },
] as const;
type Rule = (typeof EVERY)[number]["rule"];

/** Another member's Fellow, as the owner and admins see it: that it is there, never what it was told. */
export type OtherFellow = { id: string; name: string; icon: string; enabled: boolean; pausedReason: string | null; maker: string; left: boolean };
/** A person's Fellows, in Personal or in one team. */
export type Fellows = {
  fellows: Fellow[];
  /** The team's one shared Fellow. */
  shared: Fellow | null;
  others: OtherFellow[];
  /** False while the team has Fellows turned off. */
  on: boolean;
  /** How many of their own the person may have here; null is not counted on the screen. */
  each: number | null;
  /** A task runs at most once in this many minutes. */
  every: number;
  /** May change the shared one and pause others'. */
  lead: boolean;
};

const KNOWN_KEY = "tara:v2:fellows";
/** The last list read in each place this visit. The key holds the account, so another sign-in never sees it. */
const known = new Map<string, Fellows>();
const reading = new Map<string, Promise<Fellows>>();
const keyOf = (team?: string) => {
  const { viewer } = useWorkspaceStore.getState();
  return viewer.status === "user" ? `${KNOWN_KEY}:${viewer.user.id}${team ? `:${team}` : ""}` : null;
};

/** The last list seen, to paint at once while a new one is read: this visit's, else what this browser kept. */
export function knownFellows(team?: string): Fellows | null {
  const key = keyOf(team);
  if (!key) return null;
  const seen = known.get(key);
  if (seen) return seen;
  try {
    const saved = JSON.parse(window.localStorage.getItem(key) ?? "null") as Fellows | null;
    return saved && Array.isArray(saved.fellows) && Array.isArray(saved.others) && saved.fellows.every((one) => typeof one?.id === "string" && Array.isArray(one.tasks)) ? saved : null;
  } catch { return null; }
}

/** Kept without the tasks' past sessions, which can be long and are only on a Fellow's own page. */
function keep(key: string | null, list: Fellows) {
  if (!key) return;
  known.set(key, list);
  const short = (one: Fellow): Fellow => ({ ...one, tasks: one.tasks.map((task) => ({ ...task, sessions: [] })) });
  try { window.localStorage.setItem(key, JSON.stringify({ ...list, shared: list.shared && short(list.shared), fellows: list.fellows.slice(0, 50).map(short) })); } catch { /* private mode or full: only this visit */ }
}

type Run = (action: string, input: Record<string, unknown>, yes?: boolean) => Promise<unknown>;

/** Pressing a button is the person's yes. */
function client(fetchList: () => Promise<Fellows>, run: Run, team?: string) {
  const list = async () => {
    const key = keyOf(team);
    const next = await fetchList();
    // Signed out or changed meanwhile: it is not this account's to keep.
    if (key === keyOf(team)) keep(key, next);
    return next;
  };
  return {
    /** Always asks again: for after a change. */
    list,
    /** For showing: the sidebar and a Fellow's page ask at the same moment, so they share one answer. */
    look: () => {
      const key = keyOf(team) ?? "";
      const now = reading.get(key) ?? list().finally(() => reading.delete(key));
      reading.set(key, now);
      return now;
    },
    /** A fellow may start with no task; it gets more later, each on its own schedule. */
    create: async (fellow: { name: string; brief: string; icon: string; shared?: boolean }, task: { brief: string; rule: Rule; sessionMode?: TaskSessionMode; mayAct?: boolean } | null, tz: string) =>
      (await run("create", { ...fellow, tasks: task ? [{ brief: task.brief, schedule: { rule: task.rule, tz }, sessionMode: task.sessionMode ?? "fresh", ...(task.mayAct ? { mayAct: true } : {}) }] : [] }, true)) as Fellow,
    update: async (fellowId: string, changes: { name?: string; brief?: string; icon?: string; maxPerDay?: number }) =>
      (await run("update", { fellowId, ...changes })) as Fellow,
    pause: async (fellowId: string) => { await run("pause", { fellowId }); },
    resume: async (fellowId: string) => { await run("resume", { fellowId }); },
    /** What it told them is on their screen, so the buddy need not bring it. Personal Fellows only. */
    seen: async (fellowId: string) => { if (!team) await run("mark_seen", { fellowId }); },
    /** The fellow leaves the active list; its channel and Brain record stay. */
    remove: async (fellowId: string) => { await run("delete", { fellowId }, true); },
    addTask: async (fellowId: string, brief: string, rule: Rule, tz: string, sessionMode: TaskSessionMode = "fresh", mayAct = false) =>
      (await run("add_task", { fellowId, task: { brief, schedule: { rule, tz }, sessionMode, ...(mayAct ? { mayAct: true } : {}) } }, true)) as FellowTask,
    stopTask: async (taskId: string) => { await run("stop_task", { taskId }); },
    /** In a team: the shared Fellow takes over the tasks of one whose maker left. */
    adopt: async (fellowId: string) => { await run("adopt", { fellowId }); },
  };
}

export type FellowsClient = ReturnType<typeof client>;

const personal = client(
  async () => ({ ...((await apps.run("fellows", "list", {})).result as { fellows: Fellow[] }), shared: null, others: [], on: true, each: null, every: 0, lead: true }),
  async (action, input, yes) => (await apps.run("fellows", action, input, yes ? { yes: true } : undefined)).result,
);

/** The person's own Fellows, or those of a team they are in. */
export const fellowsClient = (team?: string): FellowsClient => (team ? client(() => teamsClient.fellows<Fellows>(team), (action, input) => teamsClient.fellow(team, action, input), team) : personal);
