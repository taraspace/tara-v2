import { createTaraTeam, type NewTeamAgent, type TeamAgent, type TeamTriggerInput } from "@tara/sdk";

import { authorization } from "@/lib/core";

/** TaraTeam is a core app (`crates/team`): the screen runs its actions. A button press is the person's yes. */
export const teamClient = createTaraTeam({
  baseUrl: "",
  token: () => authorization().then(({ authorization }) => authorization.slice("Bearer ".length)),
});

/** Tara's tools after which an open list of agents is out of date. */
export const changesTeam = (tool: string) =>
  tool === "team_create_agent" || tool === "team_update_agent" || tool === "team_remove_agent" || tool === "team_run_agent";

export type TriggerKind = TeamTriggerInput["trigger"];

/** What the form holds: every field as typed, so switching the kind keeps what was written. */
export type AgentForm = {
  name: string;
  brief: string;
  model: string;
  kind: TriggerKind;
  cron: string;
  zone: string;
  /** Hours between runs, for `every`. */
  hours: string;
  /** `datetime-local` text, read in the person's own zone, for `once`. */
  at: string;
  topic: string;
};

/** The person's own zone, where the browser knows it. */
export const ownZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

export const blankForm = (model = ""): AgentForm => ({
  name: "",
  brief: "",
  model,
  kind: "cron",
  cron: "0 8 * * *",
  zone: ownZone(),
  hours: "6",
  at: "",
  topic: "spaces.upload",
});

/** Events the core sends today, with words for them. */
export const TOPICS = [
  { topic: "spaces.upload", label: "Someone uploads a file to one of your Spaces" },
  { topic: "calendar.invite", label: "You are invited to an event" },
] as const;

/** `2026-12-24T09:00` in the browser's zone, as a moment with its offset. */
export function withOffset(local: string, offsetMinutes = new Date(local).getTimezoneOffset()): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local)) return null;
  const ahead = -offsetMinutes;
  const sign = ahead < 0 ? "-" : "+";
  const size = Math.abs(ahead);
  return `${local}:00${sign}${String(Math.floor(size / 60)).padStart(2, "0")}:${String(size % 60).padStart(2, "0")}`;
}

/** The form as the create action takes it, or what is missing. The core checks the rest. */
export function agentFrom(form: AgentForm): { agent: NewTeamAgent } | { problem: string } {
  const name = form.name.trim();
  const brief = form.brief.trim();
  const model = form.model.trim();
  if (!name) return { problem: "Give the agent a name." };
  if (!brief) return { problem: "Say what it does on each run." };
  if (!model) return { problem: "Pick a model." };
  const base = { name, brief, model };
  switch (form.kind) {
    case "cron":
      if (!form.cron.trim()) return { problem: "Write a schedule, such as 0 8 * * * for 8:00 every day." };
      return { agent: { ...base, trigger: "cron", cron: form.cron.trim(), zone: form.zone.trim() || "UTC" } };
    case "every": {
      const hours = Number(form.hours);
      if (!Number.isFinite(hours) || hours < 0.25 || hours > 720) return { problem: "Every is from a quarter of an hour to 30 days (720 hours)." };
      return { agent: { ...base, trigger: "every", everySeconds: Math.round(hours * 3600) } };
    }
    case "once": {
      const at = withOffset(form.at);
      if (!at) return { problem: "Pick when it runs." };
      return { agent: { ...base, trigger: "once", at } };
    }
    case "event":
      return { agent: { ...base, trigger: "event", topic: form.topic } };
  }
}

/** A moment as the person reads it, in their own zone. */
export const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "");

/** `2026-12-24T09:00` in the browser's zone, for a `datetime-local` box. */
export function localInput(iso: string | null): string {
  if (!iso) return "";
  const moment = new Date(iso);
  if (Number.isNaN(moment.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${moment.getFullYear()}-${pad(moment.getMonth() + 1)}-${pad(moment.getDate())}T${pad(moment.getHours())}:${pad(moment.getMinutes())}`;
}

/** An agent as the form shows it, so editing starts from what is saved. */
export function formFrom(agent: TeamAgent): AgentForm {
  const form: AgentForm = { ...blankForm(agent.model), name: agent.name, brief: agent.brief, kind: agent.trigger.kind };
  switch (agent.trigger.kind) {
    case "cron":
      return { ...form, cron: agent.trigger.cron, zone: agent.trigger.zone };
    case "every":
      return { ...form, hours: String(agent.trigger.seconds / 3600) };
    case "once":
      return { ...form, at: localInput(agent.trigger.at) };
    case "event":
      return { ...form, topic: agent.trigger.topic };
  }
}
