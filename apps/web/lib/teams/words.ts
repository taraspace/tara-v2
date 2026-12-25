/** What happened in a team, and what a person is told, in plain words. */
import type { TeamEvent, Waiting } from "@tara/sdk";

import { dollars } from "@/lib/core";

const text = (value: unknown) => (typeof value === "string" ? value : "");
const money = (value: unknown) => (typeof value === "number" ? dollars(value) : "");
const limit = (value: unknown) => (typeof value === "number" ? dollars(value) : "no limit");
const role = (value: unknown) => (value === "admin" ? "an admin" : value === "owner" ? "the owner" : "a member");

function control(name: unknown, value: unknown) {
  if (name === "webSearch") return `turned web search ${value === true ? "on" : "off"}`;
  if (name === "models") return Array.isArray(value) ? `limited the models to ${value.join(", ")}` : "allowed all models";
  if (name === "fellows") return `turned Fellows ${value === true ? "on" : "off"}`;
  if (name === "fellowsEach") return value === 0 ? "left only the shared Fellow" : `allowed each member ${String(value)} ${value === 1 ? "Fellow" : "Fellows"}`;
  if (name === "fellowsEvery") return `let Fellows’ tasks run ${value === 1440 ? "once a day" : value === 60 ? "every hour" : `every ${String(value)} minutes`} at most`;
  return `changed ${text(name)}`;
}

/** One line of the activity list, after the person's name. */
export function eventWords({ by, kind, detail }: Pick<TeamEvent, "by" | "kind" | "detail">): string {
  if (kind === "handover_done") return `${text(detail.name)} now owns the team`;
  if (kind === "handover_cancelled" && !by) return "The handover ran out";
  const who = by ?? "Tara";
  const fellow = `${detail.shared === true ? "the team’s Fellow" : "the Fellow"} ${text(detail.name)}`;
  const words: Record<string, () => string> = {
    created: () => "made the team",
    renamed: () => "renamed the team",
    closed: () => "closed the team",
    opened: () => "opened the team again",
    invited: () => `invited ${text(detail.email)}`,
    invite_cancelled: () => `cancelled the invitation for ${text(detail.email)}`,
    joined: () => "joined",
    left: () => "left",
    removed: () => `removed ${text(detail.name)}`,
    role: () => `made ${text(detail.name)} ${role(detail.role)}`,
    handover_asked: () => (detail.kind === "take" ? "asked to take over the team" : `asked ${text(detail.name)} to take the team`),
    handover_refused: () => "refused the handover",
    handover_cancelled: () => "cancelled the handover",
    credit: () => `added ${money(detail.amount)}`,
    team_limit: () => `set the team's monthly limit to ${limit(detail.limit)}`,
    member_limit: () => `set ${text(detail.name)}'s monthly limit to ${limit(detail.limit)}`,
    fellow_limit: () => `set the monthly limit of the team’s Fellow to ${limit(detail.limit)}`,
    fellow_made: () => `made ${fellow}`,
    fellow_changed: () => `changed ${fellow}`,
    fellow_paused: () => `paused ${fellow}`,
    fellow_resumed: () => `started ${fellow} again`,
    fellow_retired: () => `retired ${fellow}`,
    fellow_adopted: () => `gave the tasks of ${text(detail.name)} to the team’s Fellow`,
    fellow_task_added: () => `gave ${fellow} a task`,
    fellow_task_stopped: () => `stopped a task of ${fellow}`,
    control: () => control(detail.control, detail.value),
    note_archived: () => `archived the note “${text(detail.title)}”`,
    note_restored: () => `brought back the note “${text(detail.title)}”`,
  };
  return `${who} ${words[kind]?.() ?? kind.replaceAll("_", " ")}`;
}

export function noticeWords({ team, kind, detail }: Pick<Extract<Waiting, { type: "notice" }>, "team" | "kind" | "detail">): string {
  const words: Record<string, () => string> = {
    removed: () => `You were removed from ${team.name}.`,
    role: () => `You are now ${role(detail.role)} of ${team.name}.`,
    handover_done: () => `${text(detail.name) || "Someone new"} now owns ${team.name}.`,
    handover_refused: () => `The handover of ${team.name} was refused.`,
    credit_low: () => `${team.name} is almost out of credit.`,
    limit_near: () => `You have used most of your monthly limit in ${team.name}.`,
  };
  return words[kind]?.() ?? `Something changed in ${team.name}.`;
}

export function handoverWords(item: Extract<Waiting, { type: "handover" }>): string {
  return item.kind === "give"
    ? `${item.from} wants to hand ${item.team.name} to you. You would be its owner.`
    : `${item.from} asks to take over ${item.team.name}. If you do not refuse by ${day(item.endsAt)}, they become its owner.`;
}

export function day(at: string) {
  const date = new Date(at);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

export function ago(at: string, now = Date.now()) {
  const minutes = Math.floor((now - new Date(at).getTime()) / 60_000);
  if (Number.isNaN(minutes)) return "";
  if (minutes < 2) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} h ago`;
  return day(at);
}

/** Dollars typed by a person as whole units, or null when it is not an amount. */
export function units(typed: string): number | null {
  const match = /^\$?\s*(\d{1,7}(?:\.\d{0,3})?|\.\d{1,3})$/.exec(typed.trim());
  return match ? Math.round(Number(match[1]) * 1000) : null;
}
