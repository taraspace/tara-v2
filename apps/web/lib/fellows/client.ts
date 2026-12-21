import { createTaraApps } from "@tara/sdk";

import { authorization } from "@/lib/core";

/** Fellows is a core app (`crates/fellows`): the sidebar runs its actions. */
const apps = createTaraApps({
  baseUrl: "",
  token: () => authorization().then(({ authorization }) => authorization.slice("Bearer ".length)),
});

export type FellowTaskSession = { id: string; title: string; turnId?: string | null; status?: string | null; run?: number | null; runAt?: string | null; finishedAt?: string | null; summary?: string | null };
export type TaskSessionMode = "fresh" | "continuous";
export type FellowTask = { id: string; chatId?: string | null; brief: string; schedule: unknown; sessionMode?: TaskSessionMode; enabled: boolean; pausedReason: string | null; nextRunAt: string | null; runs: number; lastRunAt?: string | null; sessions?: FellowTaskSession[]; sessionCount?: number };

/** How a task uses sessions: fresh keeps context small; continuous keeps one session for ongoing history. */
export const SESSION_MODES: readonly { value: TaskSessionMode; label: string; hint: string }[] = [
  { value: "fresh", label: "Fresh session each run", hint: "Small context; best for research, news, monitoring and heavy tasks." },
  { value: "continuous", label: "One continuous session", hint: "All runs share one session; best for short recurring tasks that need history." },
];
export const sessionModeLabel = (mode: TaskSessionMode | undefined) => SESSION_MODES.find((item) => item.value === (mode ?? "fresh"))?.label ?? "Fresh session each run";
export type Fellow = { id: string; name: string; brief: string; icon: string; model: string; enabled: boolean; pausedReason: string | null; nextRunAt: string | null; runs: number; maxPerDay: number; lastRunAt?: string | null; tasks: FellowTask[] };

/** What the create form offers; the core takes any schedule, this is the short way. */
export const EVERY = [
  { label: "Every 5 minutes", rule: { kind: "every", seconds: 300 } },
  { label: "Every hour", rule: { kind: "every", seconds: 3600 } },
  { label: "Every day at 9:00", rule: { kind: "cron", pattern: "0 9 * * *" } },
  { label: "Weekdays at 9:00", rule: { kind: "cron", pattern: "0 9 * * 1-5" } },
] as const;

export const fellowsClient = {
  list: async () => ((await apps.run("fellows", "list", {})).result as { fellows: Fellow[] }).fellows,
  /** Pressing the button is the person's yes. A fellow may start with no task; it gets more later, each on its own schedule. */
  create: async (name: string, brief: string, icon: string, task: { brief: string; rule: (typeof EVERY)[number]["rule"]; sessionMode?: TaskSessionMode } | null, tz: string) =>
    (await apps.run("fellows", "create", { name, brief, icon, tasks: task ? [{ brief: task.brief, schedule: { rule: task.rule, tz }, sessionMode: task.sessionMode ?? "fresh" }] : [] }, { yes: true })).result as Fellow,
  update: async (fellowId: string, changes: { name?: string; brief?: string; icon?: string; maxPerDay?: number }) =>
    (await apps.run("fellows", "update", { fellowId, ...changes })).result as Fellow,
  pause: async (fellowId: string) => { await apps.run("fellows", "pause", { fellowId }); },
  resume: async (fellowId: string) => { await apps.run("fellows", "resume", { fellowId }); },
  /** Pressing Retire and confirming is the person's yes. The fellow leaves the active list; its channel and Brain record stay. */
  remove: async (fellowId: string) => { await apps.run("fellows", "delete", { fellowId }, { yes: true }); },
  addTask: async (fellowId: string, brief: string, rule: (typeof EVERY)[number]["rule"], tz: string, sessionMode: TaskSessionMode = "fresh") =>
    (await apps.run("fellows", "add_task", { fellowId, task: { brief, schedule: { rule, tz }, sessionMode } }, { yes: true })).result as FellowTask,
  stopTask: async (taskId: string) => { await apps.run("fellows", "stop_task", { taskId }); },
};
