import { createTaraApps } from "@tara/sdk";

import { authorization } from "@/lib/core";

/** The site audit is a core app (`crates/audit`): signed in, the screen runs its actions; signed out, the public route. */
const apps = createTaraApps({
  baseUrl: "",
  token: () => authorization().then(({ authorization }) => authorization.slice("Bearer ".length)),
});

export type Check = { id: string; group: string; label: string; pass: boolean; detail: string; weight: number; fix: string };
export type Issue = { id: string; title: string; severity: "high" | "medium" | "low"; evidence: string; fix: string };
export type AuditPage = { url: string; status: number; title: string; description: string; h1: string | null; words: number; images: number; imagesMissingAlt: number; nextSteps: number };
export type Speed = { performance: number | null; seo: number | null; accessibility: number | null; lcpSeconds: number | null; fcpSeconds: number | null; totalBlockingMs: number | null; cls: number | null };
export type Review = { summary: string; issues: { title: string; severity: "high" | "medium" | "low"; evidence: string; fix: string; example: string | null }[] };
/** What the deep audit adds. The screenshot is only in the answer to the run that took it, never kept. */
export type Deep = { review: Review; speed: Speed | null; model: string; screenshot?: string };
export type AuditResult = {
  id?: string;
  url: string;
  host: string;
  score: number;
  summary: string;
  scores: { id: string; label: string; score: number }[];
  checks: Check[];
  issues: Issue[];
  pages: AuditPage[];
  notes: string;
  deep?: Deep;
};
export type AuditRow = { id: string; host: string; url: string | null; score: number | null; at: number };

const run = async <T>(action: string, input: Record<string, unknown> = {}, yes = false) => (await apps.run("audit", action, input, { yes })).result as T;

export const auditClient = {
  /** Signed in: kept in the member's history. */
  run: (url: string) => run<AuditResult>("run", { url }),
  /** Signed in only: spends credit (pressing the button is the person's yes, so the screen sends it; Tara asks in chat instead). */
  deep: (url: string) => run<AuditResult>("deep", { url }, true),
  history: () => run<{ audits: AuditRow[] }>("list"),
  read: (id: string) => run<AuditResult>("read", { id }),
  /** Signed out: nothing is kept. */
  async runPublic(url: string): Promise<AuditResult> {
    const answer = await fetch("/v1/public/audit", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ url }) });
    const body = (await answer.json().catch(() => null)) as (AuditResult & { error?: string | { message?: string }; message?: string }) | null;
    if (!answer.ok || !body) {
      const text = typeof body?.error === "string" ? body.error : body?.error?.message ?? body?.message;
      throw new Error(text ?? (answer.status === 429 ? "That is enough free audits for today. Sign in for more." : "The audit could not be run. Try again in a moment."));
    }
    return body;
  },
};
