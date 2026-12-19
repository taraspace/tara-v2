/** TaraTeam: a member's proactive agents. Each runs by itself on a schedule or an event, as a reply in its own chat
 * on the member's credit. These are the `team` app's actions (`/v1/apps/team/...`), with types. Making, changing,
 * removing and running an agent ask first: pass `yes` only once the person has agreed. */
import type { ActionAnswer } from "./apps";
import { createTaraApps } from "./apps";
import type { TaraChatOptions } from "./chat";

export type TeamTrigger =
  | { kind: "cron"; cron: string; zone: string }
  | { kind: "every"; seconds: number }
  | { kind: "once"; at: string | null }
  | { kind: "event"; topic: string };

export type TeamAgent = {
  agentId: string;
  /** The chat every run of this agent is a turn in. */
  chatId: string;
  name: string;
  brief: string;
  model: string;
  trigger: TeamTrigger;
  enabled: boolean;
  /** Why it is off: turned off, ran once, or paused after failed runs. */
  pausedReason: string | null;
  failures: number;
  nextRunAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type TeamRunStatus = "queued" | "leased" | "started" | "done" | "failed" | "skipped";
export type TeamRun = {
  /** Also the id of the run's turn in the agent's chat. */
  runId: string;
  kind: "cron" | "every" | "once" | "event" | "manual";
  status: TeamRunStatus;
  reason: string | null;
  tries: number;
  dueAt: string;
  startedAt: string | null;
  finishedAt: string | null;
};

/** How a trigger is written to the actions: flat fields beside `trigger`. */
export type TeamTriggerInput =
  | { trigger: "cron"; cron: string; zone?: string }
  | { trigger: "every"; everySeconds: number }
  | { trigger: "once"; at: string }
  | { trigger: "event"; topic: string };

export type NewTeamAgent = { name: string; brief: string; model: string; enabled?: boolean } & TeamTriggerInput;
export type TeamAgentChange = { name?: string; brief?: string; model?: string; enabled?: boolean } & (TeamTriggerInput | { trigger?: undefined });

/** The flat action arguments for a trigger, so a typo in one kind's field cannot reach another kind. */
export function teamTriggerInput(trigger: TeamTrigger): TeamTriggerInput {
  switch (trigger.kind) {
    case "cron":
      return { trigger: "cron", cron: trigger.cron, zone: trigger.zone };
    case "every":
      return { trigger: "every", everySeconds: trigger.seconds };
    case "once":
      if (!trigger.at) throw new Error("A one-off trigger needs a moment");
      return { trigger: "once", at: trigger.at };
    case "event":
      return { trigger: "event", topic: trigger.topic };
  }
}

/** Words for a trigger, for lists and confirmations. */
export function describeTeamTrigger(trigger: TeamTrigger): string {
  switch (trigger.kind) {
    case "cron":
      return `${trigger.cron} (${trigger.zone})`;
    case "every": {
      const { seconds } = trigger;
      if (seconds % 86400 === 0) return seconds === 86400 ? "every day" : `every ${seconds / 86400} days`;
      if (seconds % 3600 === 0) return seconds === 3600 ? "every hour" : `every ${seconds / 3600} hours`;
      return `every ${Math.round(seconds / 60)} minutes`;
    }
    case "once":
      return trigger.at ? `once at ${trigger.at}` : "once";
    case "event":
      return `on ${trigger.topic}`;
  }
}

type Confirm = { yes?: boolean; key?: string };

/** `token` gives a session token. `key` makes a retried call do nothing twice; one is made when none is given. */
export function createTaraTeam(options: TaraChatOptions) {
  const apps = createTaraApps(options);
  const run = async <T>(action: string, args: Record<string, unknown>, confirm: Confirm = {}) =>
    ((await apps.run("team", action, args, { ...confirm, key: confirm.key ?? crypto.randomUUID() })) as ActionAnswer & { result: T }).result;
  return {
    list: async () => (await run<{ agents: TeamAgent[] }>("list", {})).agents,
    create: (agent: NewTeamAgent, confirm: Confirm = {}) => run<TeamAgent>("create", agent, confirm),
    update: (agentId: string, change: TeamAgentChange, confirm: Confirm = {}) => run<TeamAgent>("update", { agentId, ...change }, confirm),
    remove: (agentId: string, confirm: Confirm = {}) => run<{ agentId: string; removed: true }>("remove", { agentId }, confirm),
    /** Queues a run now; it shows in `runs` and in the agent's chat. */
    runNow: (agentId: string, confirm: Confirm = {}) => run<{ runId: string; status: TeamRunStatus }>("run", { agentId }, confirm),
    runs: (agentId: string, limit = 20) => run<{ chatId: string; runs: TeamRun[] }>("runs", { agentId, limit }),
  };
}

export type TaraTeam = ReturnType<typeof createTaraTeam>;
