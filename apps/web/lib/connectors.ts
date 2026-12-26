/** The services Tara can use for a person (`/v1/connectors`). The core keeps the sign-ins; this only asks. */
import { authorization, failure } from "@/lib/core";

export type Connector = {
  id: string;
  name: string;
  type: "oauth" | "mcp";
  description: string;
  /** The heading it stands under in Explore. */
  group: string;
  /** Things to ask Tara once it is connected. */
  examples: string[];
  connected: boolean;
  /** The service ended the sign-in; Tara cannot use it until they sign in again. */
  needsSignIn: boolean;
  since: string | null;
  canSignIn: boolean;
};

/** One thing a connected service lets Tara do, in the service's own words. */
export type ConnectorTool = { name: string; title: string | null; description: string; readOnly: boolean };

/** An MCP server the person added by its address (`/v1/mcp-servers`). */
export type OwnServer = {
  id: string;
  name: string;
  url: string;
  transport: string;
  auth: "none" | "bearer" | "headers" | "oauth";
  headerNames: string[];
  signedIn: boolean;
  enabled: boolean;
  trustReadOnly: boolean;
};

/** A name to start from: `https://mcp.example.com/sse` is "Example". */
export function nameFor(address: string) {
  let host: string;
  try {
    host = new URL(address.trim()).hostname;
  } catch {
    return "";
  }
  const parts = host.split(".").filter((part) => !["mcp", "www", "api"].includes(part));
  const word = (parts.length > 1 ? parts[parts.length - 2] : parts[0]) ?? "";
  return word.charAt(0).toUpperCase() + word.slice(1);
}

export async function send(path: string, init: RequestInit = {}) {
  const headers = { ...(await authorization()), ...(init.body ? { "content-type": "application/json" } : {}) };
  const response = await fetch(path, { ...init, headers });
  if (!response.ok) throw await failure(response);
  return response.json();
}

/** Goes to the service's sign-in page, which sends the browser back here. */
export async function signIn(id: string) {
  const returnTo = window.location.pathname + window.location.search;
  const { url } = await send(`/v1/connectors/${id}/connect`, { method: "POST", body: JSON.stringify({ returnTo }) }) as { url: string };
  window.location.assign(url);
}

/** The same for a person's own server. One added without a key is first marked as one that is signed in to. */
export async function signInOwn(server: OwnServer) {
  const path = `/v1/mcp-servers/${server.id}`;
  if (server.auth !== "oauth") await send(path, { method: "PATCH", body: JSON.stringify({ auth: "oauth" }) });
  const returnTo = window.location.pathname + window.location.search;
  const { url } = await send(`${path}/connect`, { method: "POST", body: JSON.stringify({ returnTo }) }) as { url: string };
  window.location.assign(url);
}

const has = (text: string, words: string) => text.toLowerCase().includes(words.trim().toLowerCase());

/** The services that match, under their headings, in the core's order. */
export function grouped(list: Connector[], find: string): [string, Connector[]][] {
  const groups = new Map<string, Connector[]>();
  for (const item of list) {
    if (!has(`${item.name} ${item.description} ${item.group}`, find)) continue;
    groups.set(item.group, [...(groups.get(item.group) ?? []), item]);
  }
  return [...groups];
}

/** `list_issues` and `listIssues` as people would write them: "List issues". */
export function toolName(tool: Pick<ConnectorTool, "name" | "title">) {
  if (tool.title) return tool.title;
  const words = tool.name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[-_.]+/g, " ").trim().toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** The tools that match, those that only look first apart from those that can change something. */
export function splitTools(tools: ConnectorTool[], find: string) {
  const found = tools.filter((tool) => has(`${toolName(tool)} ${tool.name} ${tool.description}`, find));
  return { reads: found.filter((tool) => tool.readOnly), acts: found.filter((tool) => !tool.readOnly) };
}

/** The start of a tool's description: services write them for AI, pages long, and people need only what it does. */
export function inShort(description: string, max = 200) {
  const text = description.replace(/\s+/g, " ").trim();
  let short = "";
  for (const sentence of text.split(/(?<=[.!?])\s+(?=[A-Z])/)) {
    if (short && short.length + sentence.length + 1 > max) break;
    short = short ? `${short} ${sentence}` : sentence;
  }
  return short.length > max * 1.5 ? `${short.slice(0, max).replace(/\s+\S*$/, "")}…` : short;
}
