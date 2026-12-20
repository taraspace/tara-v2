import { createTaraApps } from "@tara/sdk";

import { authorization } from "@/lib/core";

/** Fellows is a core app (`crates/fellows`): the sidebar runs its actions. */
const apps = createTaraApps({
  baseUrl: "",
  token: () => authorization().then(({ authorization }) => authorization.slice("Bearer ".length)),
});

export type FellowTask = { id: string; brief: string; enabled: boolean; pausedReason: string | null; nextRunAt: string | null; runs: number };
export type Fellow = { id: string; name: string; brief: string; enabled: boolean; pausedReason: string | null; nextRunAt: string | null; runs: number; tasks: FellowTask[] };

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
  create: async (name: string, brief: string, task: { brief: string; rule: (typeof EVERY)[number]["rule"] } | null, tz: string) =>
    (await apps.run("fellows", "create", { name, brief, tasks: task ? [{ brief: task.brief, schedule: { rule: task.rule, tz } }] : [] }, { yes: true })).result as Fellow,
  pause: async (fellowId: string) => { await apps.run("fellows", "pause", { fellowId }); },
  resume: async (fellowId: string) => { await apps.run("fellows", "resume", { fellowId }); },
};
