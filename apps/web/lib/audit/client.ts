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
/** What a deep audit costs, all in. The core charges it (`deep::PRICE` in `crates/audit`); this is only what the screen says. */
export const DEEP_PRICE = "$10";
export type DeepPicture = { url: string; screen: "laptop" | "desktop" | "phone"; type: string };
/** What the deep audit adds. It is made in the background: `running` until it is `done` or `failed`. Audits from before have no state. */
export type Deep =
  | { state: "running" }
  | { state: "failed"; error: string }
  | { state?: "done"; review: Review; speed: Speed | null; model: string; pictures?: DeepPicture[] };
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
  /** Paths left out because only signed-in people can use them. Audits from before have none. */
  skipped?: string[];
  notes: string;
  deep?: Deep;
};
export type AuditRow = { id: string; host: string; url: string | null; score: number | null; at: number; deep: boolean };

const run = async <T>(action: string, input: Record<string, unknown> = {}, options: { yes?: boolean; key?: string } = {}) => (await apps.run("audit", action, input, options)).result as T;

export const auditClient = {
  /** Signed in: kept in the member's history. */
  run: (url: string) => run<AuditResult>("run", { url }),
  /**
   * Signed in only: spends credit, so the screen asks first. Answers with the free audit and goes on in the background;
   * `read` it until `deep.state` is no longer `running`. `key` makes a second try pay nothing twice.
   */
  deep: (url: string, key: string) => run<AuditResult>("deep", { url }, { yes: true, key }),
  history: () => run<{ audits: AuditRow[] }>("list"),
  read: (id: string) => run<AuditResult>("read", { id }),
  /** One picture of a deep audit as a local address for an <img>; the caller revokes it. */
  async picture(id: string, number: number): Promise<string> {
    const answer = await fetch(`/v1/audits/${encodeURIComponent(id)}/pictures/${number}`, { headers: await authorization() });
    if (!answer.ok) throw new Error("The picture could not be loaded.");
    return URL.createObjectURL(await answer.blob());
  },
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
