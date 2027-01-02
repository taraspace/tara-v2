/** LSI, the public research library, is a core app (`crates/lsi`): the screen only runs its actions. */
import { appsClient as apps } from "@/lib/orbit/apps-client";

export type Domain = { id: string; name: string; description: string | null; findings: number; openQuestions: number };
export type FindingCard = { id: string; title: string; domain: string; topic: string | null; question: string; answers: string | null; createdAt: string };
export type Link = { type: "supporting" | "conflicting" | "related"; id: string; title: string };
export type Finding = {
  id: string; title: string; domain: string; topic: string | null; question: string; hypothesis: string | null; method: string;
  findings: string[]; limitations: string; conclusion: string; openQuestions: string[] | null; references: string[] | null;
  answers: string | null; createdAt: string; relations: Link[]; citedBy: Link[];
  provenance: { tool?: string; version?: string; models?: string[] } | null;
};
export type Question = { id: string; text: string; domain: string; topic: string | null; status: "open" | "answered"; answeredBy: number };

export const PAGE = 30;

const run = async <T>(action: string, input: Record<string, unknown> = {}) => (await apps.run("lsi", action, input)).result as T;
const within = (domain: string | null) => (domain ? { domain } : {});

export const lsiClient = {
  domains: () => run<{ domains: Domain[] }>("domains"),
  search: (query: string, domain: string | null, offset: number) =>
    run<{ results: FindingCard[] }>("search", { query, ...within(domain), limit: PAGE, offset }),
  read: (id: string) => run<Finding>("read", { id }),
  questions: (query: string, domain: string | null, status: "open" | "answered", offset: number) =>
    run<{ questions: Question[] }>("questions", { query, ...within(domain), status, limit: PAGE, offset }),
};
