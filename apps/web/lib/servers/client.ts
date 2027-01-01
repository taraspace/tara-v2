import { appsClient } from "@/lib/orbit/apps-client";

/** The Servers app's actions (`crates/cloud`). Each button press is the person's yes. */
export type Server = {
  id: string; name: string; plan: string; image: string; sshUser: string; sshKeyFingerprint: string;
  status: "provisioning" | "active" | "suspended" | "deleting" | "failed";
  power: string | null; publicIp: string | null; priceUsd: number; hourlyUsd: number; monthUsd: number;
  /** Data in and out this month, what is included, and what the data over it has cost. */
  trafficGb: number; trafficLimitGb: number; extraUsd: number;
  /** Theirs, rented somewhere else: free here. `setup` is the command that lets Tara in, until she has been in. */
  own: boolean; sshPort: number; setup: string | null;
  paidUntil: string; taraAccess: boolean; suspendedAt: string | null; deleteAfter: string | null; error: string | null; createdAt: string;
};
export type Plan = { id: string; vcpu: number; ramGb: number; diskGb: number; transferGb: number; priceUsd: number; hourlyUsd: number };
export type Plans = { available: boolean; startHours: number; maxServers: number; graceDays: number; extraGbUsd: number; plans: Plan[]; images: { id: string; name: string }[] };
/** A Code project that runs on a server. */
export type Site = { projectId: string; name: string; serverId: string; url: string };
/** `creditHours` is how long the credit keeps every server on; null without one. */
export type Listed = { servers: Server[]; sites: Site[]; creditHours: number | null; creditUsd: number };
export type Container = { name: string; image: string; state: string; status: string };
type Size = { usedMb: number; totalMb: number };
export type Live = { cpuPercent?: number; cpus?: number; load?: number[]; uptimeSeconds?: number; memory?: Size; disk?: Size; docker: boolean; containers: Container[] };
export type Points = [number, number][];
export type Metrics = { hours: number; cpuPercent: Points; networkInBytes: Points; networkOutBytes: Points; healthy: boolean | null };
export type Rule = { protocol: string; fromPort: number; toPort: number; sources: string[] };
export type Ran = { exitCode: number | null; stdout: string; stderr: string };
export type SshKey = { id: string; name: string; publicKey: string; fingerprint: string };
export type Access = { taraAccess: boolean; installed?: boolean; publicKey?: string; removedFromServer?: boolean };

const run = async <T>(action: string, input: Record<string, unknown> = {}, key: string = crypto.randomUUID()) =>
  (await appsClient.run("servers", action, input, { yes: true, key })).result as T;

export const serversClient = {
  list: () => run<Listed>("list"),
  plans: () => run<Plans>("plans"),
  /** `key` names the purchase: pressing again after a lost answer buys nothing twice. */
  create: (input: { name: string; plan: string; image: string; sshKey?: string; taraAccess: boolean; priceUsd: number }, key: string) => run<Server>("create", input, key),
  connect: (input: { name: string; address: string; user: string; port: number }) => run<Server>("connect", input),
  disconnect: (serverId: string) => run<{ keyRemoved: boolean; note: string | null }>("disconnect", { serverId }),
  keys: () => run<{ keys: SshKey[] }>("ssh-keys").then((answer) => answer.keys),
  saveKey: (name: string, publicKey: string) => run<SshKey>("save-ssh-key", { name, publicKey }),
  forgetKey: (keyId: string) => run("forget-ssh-key", { keyId }),
  live: (serverId: string) => run<Live>("live", { serverId }),
  metrics: (serverId: string, hours: number) => run<Metrics>("metrics", { serverId, hours }),
  logs: (serverId: string, container: string) => run<{ log: string }>("logs", { serverId, container, lines: 200 }).then((answer) => answer.log),
  command: (serverId: string, command: string) => run<Ran>("run", { serverId, command, timeoutSeconds: 120 }),
  power: (serverId: string, action: "start" | "stop" | "reboot") => run<Server>("power", { serverId, action }),
  access: (serverId: string, taraAccess: boolean) => run<Access>("access", { serverId, taraAccess }),
  firewall: (serverId: string) => run<{ rules: Rule[] }>("firewall", { serverId }).then((answer) => answer.rules),
  setFirewall: (serverId: string, rules: Rule[]) => run("set-firewall", { serverId, rules }),
  remove: (serverId: string) => run("delete", { serverId }),
};

/** What to call the state a server is in, and how it is coloured. */
export function stateOf(server: Pick<Server, "status" | "power"> & Partial<Pick<Server, "setup">>): { label: string; tone: "good" | "wait" | "off" | "bad"; busy: boolean } {
  if (server.status === "provisioning") return { label: "Starting up", tone: "wait", busy: true };
  if (server.status === "deleting") return { label: "Deleting", tone: "wait", busy: true };
  if (server.status === "suspended") return { label: "Stopped: out of credit", tone: "bad", busy: false };
  if (server.status === "failed") return { label: "Could not be made", tone: "bad", busy: false };
  if (server.setup) return { label: "Not connected yet", tone: "wait", busy: false };
  if (server.power === "stopped") return { label: "Stopped", tone: "off", busy: false };
  if (server.power === "running" || !server.power) return { label: "Running", tone: "good", busy: false };
  return { label: { stopping: "Stopping", starting: "Starting", rebooting: "Restarting", pending: "Starting" }[server.power] ?? server.power, tone: "wait", busy: true };
}

export function size(mb: number): string {
  return mb < 1024 ? `${Math.round(mb)} MB` : `${(mb / 1024).toFixed(mb < 10_240 ? 1 : 0)} GB`;
}

export function howLong(seconds: number): string {
  const days = Math.floor(seconds / 86_400), hours = Math.floor((seconds % 86_400) / 3600), minutes = Math.floor((seconds % 3600) / 60);
  return days ? `${days}d ${hours}h` : hours ? `${hours}h ${minutes}m` : `${Math.max(1, minutes)}m`;
}

/** How people write a server down: `root@203.0.113.5`, `ssh -p 2222 me@vps.example.com`, or only an address. */
export function signIn(text: string): { address: string; user: string; port: number } | null {
  const words = text.trim().replace(/^ssh\s+/, "").split(/\s+/);
  let port = 22, where = "";
  for (let at = 0; at < words.length; at += 1) {
    if (words[at] === "-p") port = Number(words[at += 1]);
    else if (words[at].startsWith("-") || where) return null;
    else where = words[at];
  }
  const match = /^(?:([\w.-]+)@)?(\[[\da-fA-F:]+\]|[\w.-]+)(?::(\d{1,5}))?$/.exec(where);
  if (!match) return null;
  if (match[3]) port = Number(match[3]);
  return Number.isInteger(port) && port >= 1 && port <= 65_535 ? { address: match[2], user: match[1] ?? "root", port } : null;
}

/** One port or a range, `tcp`. Null when it is not a port. */
export function portRule(text: string): Rule | null {
  const match = /^(\d{1,5})(?:-(\d{1,5}))?$/.exec(text.trim());
  if (!match) return null;
  const from = Number(match[1]), to = Number(match[2] ?? match[1]);
  return from >= 1 && to <= 65_535 && from <= to ? { protocol: "tcp", fromPort: from, toPort: to, sources: [] } : null;
}

/** Cents for most amounts; what is under ten cents keeps a third digit, so an hour is never "$0.02" for two prices. */
export const money = (usd: number) => `$${usd.toFixed(usd > 0 && usd < 0.1 ? 3 : 2)}`;

/** An amount of data, from GB. */
export function data(gb: number): string {
  if (gb >= 1024) { const tb = gb / 1024; return `${Number.isInteger(tb) ? tb : tb.toFixed(1)} TB`; }
  return gb >= 10 || gb === 0 ? `${Math.round(gb)} GB` : size(gb * 1024);
}

const MONTH_HOURS = 744;
export const costFor = (plan: Pick<Plan, "priceUsd">, hours: number) => (plan.priceUsd * Math.min(hours, MONTH_HOURS)) / MONTH_HOURS;

/** What a server will have cost when the month (UTC) ends, if it is kept. */
export function byMonthEnd(server: Pick<Server, "status" | "priceUsd" | "monthUsd" | "extraUsd">, now = new Date()): number {
  if (server.status !== "active" && server.status !== "provisioning") return server.monthUsd;
  const end = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1);
  const hours = server.monthUsd - server.extraUsd + costFor(server, Math.floor((end - now.getTime()) / 3_600_000));
  return Math.min(server.priceUsd, hours) + server.extraUsd;
}

/** How long credit lasts, as the end of a sentence: "lasts about 5 days". */
export function lasts(hours: number): string {
  if (hours < 1) return "is used up";
  const days = Math.floor(hours / 24);
  if (days >= 60) return `lasts about ${Math.floor(days / 30)} months`;
  return days >= 2 ? `lasts about ${days} days` : `lasts about ${Math.floor(hours)} ${Math.floor(hours) === 1 ? "hour" : "hours"}`;
}

/** How a server is doing, in words anyone understands. `fix`: something Tara can look into. */
export function health(server: Pick<Server, "status" | "power" | "taraAccess" | "trafficGb" | "trafficLimitGb"> & Partial<Pick<Server, "own" | "setup">>, live?: Live | null): { tone: "good" | "wait" | "off" | "bad"; title: string; says: string; fix?: boolean } {
  const { label, tone } = stateOf(server);
  if (server.status === "suspended") return { tone, title: label, says: "Add credit and it starts again by itself." };
  if (server.setup) return { tone, title: label, says: "Run one command on it, and Tara can work there." };
  if (tone !== "good") return { tone, title: label, says: tone === "off" ? "It is off, so nothing on it can be opened. It still costs the same." : tone === "wait" ? "This takes a minute or so." : "Delete it and make a new one. Your credit was returned." };
  const bad = (says: string) => ({ tone: "bad" as const, title: "Needs attention", says, fix: true });
  const down = live?.containers.filter((each) => each.state !== "running" || each.status.includes("unhealthy")) ?? [];
  const full = (of?: Size) => !!of?.totalMb && of.usedMb / of.totalMb >= 0.9;
  if (full(live?.disk)) return bad("The disk is almost full, and programs fail when it is.");
  if (full(live?.memory)) return bad("The memory is almost full, so programs may stop.");
  if (down.length) return bad(down.length === 1 ? `${down[0].name} is not running.` : `${down.length} programs are not running.`);
  if (!server.own && server.trafficGb >= server.trafficLimitGb) return { tone: "bad", title: "Over its data", says: "The data included this month is used up. What it sends now costs extra." };
  if (!server.taraAccess) return { tone, title: "Running", says: "It is on. Tara is not let in, so what happens inside is not shown." };
  return live ? { tone, title: "Running well", says: "Everything is fine." } : { tone, title: "Running", says: "Looking inside…" };
}
