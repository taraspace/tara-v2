/** ARGUS is a core app (`crates/argus`): the screen runs its actions, and sends pictures to its own route. */
import { refusal, TaraError } from "@tara/sdk";

import { authorization } from "@/lib/core";
import { appsClient as apps } from "@/lib/orbit/apps-client";

export type ProjectSummary = { id: string; name: string; description: string; alertAt: number; archived: boolean; updatedAt: string; pictures: number; pendingAlerts: number };
export type Observation = { id: string; label: string; kind: "object" | "defect"; confidence: number; description: string };
export type Picture = { id: string; name: string; size: number; status: "queued" | "reading" | "done" | "failed"; summary: string; error: string | null; createdAt: string; observations: Observation[] };
export type Alert = {
  id: string; project: string; projectName: string; upload: string; title: string; severity: "low" | "medium" | "high";
  status: "pending" | "approved" | "dismissed"; note: string; confidence: number; description: string; createdAt: string;
};
/** One recorded step of the work on a project: a model call or a code step (the Observatory). */
export type TraceStep = {
  id: string; upload: string | null; subject: string | null; kind: "model" | "code" | "tool"; name: string; model: string | null;
  ok: boolean; ms: number; tokensIn: number | null; tokensOut: number | null; wrote: number; error: string | null; at: string; atMs: number;
};
export type Project = Omit<ProjectSummary, "pictures" | "pendingAlerts"> & { pictures: Picture[]; alerts: Alert[] };

/** Pictures larger than this are refused by the core. */
export const MAX_PICTURE = 8 * 1024 * 1024;

const run = async <T,>(action: string, args: Record<string, unknown>, options: { yes?: boolean; key?: string } = {}) =>
  (await apps.run("argus", action, args, options)).result as T;

export const argusClient = {
  projects: async (archived = false) => (await run<{ projects: ProjectSummary[] }>("projects", { archived })).projects,
  project: (projectId: string) => run<Project>("project", { projectId }),
  /** `key` makes a second try make no second project. */
  create: async (name: string, description: string, key: string) => (await run<{ projectId: string }>("create", { name, description }, { key })).projectId,
  /** Pressing the button is the person's yes. */
  change: (projectId: string, change: { name?: string; description?: string; alertAt?: number; archived?: boolean }) =>
    run("change", { projectId, ...change }, { yes: true }),
  trace: async (projectId: string) => (await run<{ steps: TraceStep[] }>("trace", { projectId })).steps,
  alerts: async (status?: Alert["status"]) => (await run<{ alerts: Alert[] }>("alerts", status ? { status } : {})).alerts,
  review: (alertId: string, status: "approved" | "dismissed", note = "") => run("review", { alertId, status, note }, { yes: true }),
  retry: (uploadId: string) => run("retry", { uploadId }),
  /** Sends one picture; the core reads it in the background. */
  add: async (projectId: string, file: File) => {
    const { authorization: header } = await authorization();
    const response = await fetch(`/v1/argus/projects/${encodeURIComponent(projectId)}/pictures?name=${encodeURIComponent(file.name)}`, {
      method: "POST",
      headers: { authorization: header, "content-type": file.type || "application/octet-stream" },
      body: file,
    });
    if (!response.ok) throw await refusal(response, "Upload");
  },
  /** A picture as a local address for an <img>; the caller revokes it. */
  picture: async (uploadId: string) => {
    const { authorization: header } = await authorization();
    const response = await fetch(`/v1/argus/pictures/${encodeURIComponent(uploadId)}`, { headers: { authorization: header } });
    if (!response.ok) throw new TaraError(response.status, "The picture could not be loaded");
    return URL.createObjectURL(await response.blob());
  },
};
