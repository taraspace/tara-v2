import { createTaraApps } from "@tara/sdk";

import { authorization, failure } from "@/lib/core";

/** Each button press is the person's yes (`yes: true`). Tara Deployment is a core app (`crates/deployments`): the screen runs its actions; secrets go through a session-only route. */
const apps = createTaraApps({
  baseUrl: "",
  token: () => authorization().then(({ authorization }) => authorization.slice("Bearer ".length)),
});

export type CatalogApp = {
  id: string;
  name: string;
  category: string;
  description: string;
  site: string;
  minRamMb: number;
  variables: { name: string; label: string; kind: "generate" | "ask"; optional: boolean }[];
};
export type Project = { id: string; name: string; serverId: string; createdAt: string };
export type Variable = { name: string; updatedAt: string };
export type Deployment = {
  id: string;
  projectId: string;
  serverId: string;
  app: string;
  appName: string;
  name: string;
  status: "waiting" | "queued" | "deploying" | "running" | "failed" | "removing" | "removed";
  error: string | null;
  domain: string | null;
  freeAddress: string | null;
  url: string | null;
  log: string;
  createdAt: string;
  updatedAt: string;
  variables: Variable[];
  missing?: string[];
};
export type Server = { id: string; name: string; plan: string; status: string; publicIp: string | null };
export type DomainCheck = { domain: string; serverAddress: string; found: string[]; ready: boolean; instructions: string };

const run = async <T>(app: string, action: string, input: Record<string, unknown> = {}) => (await apps.run(app, action, input, { yes: true, key: crypto.randomUUID() })).result as T;

async function env(id: string, path = "", init: RequestInit = {}) {
  const headers = { ...(await authorization()), ...(init.body ? { "content-type": "application/json" } : {}) };
  const response = await fetch(`/v1/deployments/${encodeURIComponent(id)}/env${path}`, { ...init, headers });
  if (!response.ok) throw await failure(response);
  return response.json() as Promise<{ variables?: Variable[] }>;
}

export const deploymentsClient = {
  catalog: () => run<{ apps: CatalogApp[] }>("deployments", "catalog").then((r) => r.apps),
  projects: () => run<{ projects: Project[] }>("deployments", "projects").then((r) => r.projects),
  servers: () => run<{ servers: Server[] }>("servers", "list").then((r) => r.servers),
  createProject: (name: string, serverId: string) => run<Project>("deployments", "create-project", { name, serverId }),
  archiveProject: (projectId: string) => run("deployments", "archive-project", { projectId }),
  deployments: (projectId: string) => run<{ deployments: Deployment[] }>("deployments", "deployments", { projectId }).then((r) => r.deployments),
  deploy: (projectId: string, app: string, name?: string, domain?: string) =>
    run<Deployment>("deployments", "deploy", { projectId, app, ...(name ? { name } : {}), ...(domain ? { domain } : {}) }),
  redeploy: (deploymentId: string) => run<Deployment>("deployments", "redeploy", { deploymentId }),
  remove: (deploymentId: string, deleteData: boolean) => run<Deployment>("deployments", "remove", { deploymentId, deleteData }),
  logs: (deploymentId: string) => run<{ logs: string }>("deployments", "logs", { deploymentId, lines: 120 }).then((r) => r.logs),
  checkDomain: (deploymentId: string, domain: string) => run<DomainCheck>("deployments", "check-domain", { deploymentId, domain }),
  setDomain: (deploymentId: string, domain?: string) => run<Deployment>("deployments", "set-domain", { deploymentId, ...(domain ? { domain } : {}) }),
  env: (id: string) => env(id).then((r) => r.variables ?? []),
  setEnv: (id: string, name: string, value: string) => env(id, "", { method: "PUT", body: JSON.stringify({ name, value }) }),
  removeEnv: (id: string, name: string) => env(id, `/${encodeURIComponent(name)}`, { method: "DELETE" }),
};
