import { createTaraApps } from "@tara/sdk";

import { authorization } from "@/lib/core";

/** Brain is a core app (`crates/brain`): it reads a person's chats and tool calls and writes nothing. */
const token = () => authorization().then(({ authorization }) => authorization.slice("Bearer ".length));
const apps = createTaraApps({ baseUrl: "", token });

export type BrainSession = { id: string; title: string; kind: "session" | "fellow" | "fellow_task"; archived: boolean; updatedAt: string; turns: number; calls: number; summary: string; topic: number };
export type BrainKind = "read" | "write" | "delete" | "action" | "agent" | "ask";
export type BrainLink = { chatId: string; tool: string; kind: BrainKind; count: number };
export type BrainHelper = { id: string; chatId: string; status: string; tools: { tool: string; kind: BrainKind; count: number }[] };
export type BrainSimilar = { a: string; b: string; score: number };
export type BrainGraph = { sessions: BrainSession[]; links: BrainLink[]; similar: BrainSimilar[]; helpers: BrainHelper[] };
export type BrainCall = { turnId: string; name: string; kind: BrainKind; ok: boolean | null; at: string; millis: number | null };
export type BrainTurn = { id: string; parentId: string | null; model: string; status: string; subagent: boolean; at: string };
export type BrainDetail = { session: BrainSession; turns: BrainTurn[]; calls: BrainCall[] };

const run = async <T>(action: string, input: Record<string, unknown> = {}) => (await apps.run("brain", action, input)).result as T;

export const brainClient = {
  graph: () => run<BrainGraph>("graph"),
  session: (chatId: string) => run<BrainDetail>("session", { chatId }),
};
