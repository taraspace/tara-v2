import { appsClient } from "@/lib/orbit/apps-client";

/** The Servers app's actions (`crates/cloud`). Each button press is the person's yes. */
export type Server = {
  id: string; name: string; plan: string; image: string; sshUser: string; sshKeyFingerprint: string;
  status: "provisioning" | "active" | "suspended" | "deleting" | "failed";
  power: string | null; publicIp: string | null; priceUsd: number; hourlyUsd: number; monthUsd: number;
  paidUntil: string; taraAccess: boolean; suspendedAt: string | null; deleteAfter: string | null; error: string | null; createdAt: string;
};
export type Plan = { id: string; vcpu: number; ramGb: number; diskGb: number; transferGb: number; priceUsd: number; hourlyUsd: number };
export type Plans = { available: boolean; startHours: number; maxServers: number; graceDays: number; plans: Plan[]; images: { id: string; name: string }[] };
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
  list: () => run<{ servers: Server[] }>("list").then((answer) => answer.servers),
  plans: () => run<Plans>("plans"),
  /** `key` names the purchase: pressing again after a lost answer buys nothing twice. */
  create: (input: { name: string; plan: string; image: string; sshKey?: string; taraAccess: boolean; priceUsd: number }, key: string) => run<Server>("create", input, key),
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
export function stateOf(server: Pick<Server, "status" | "power">): { label: string; tone: "good" | "wait" | "off" | "bad"; busy: boolean } {
  if (server.status === "provisioning") return { label: "Starting up", tone: "wait", busy: true };
  if (server.status === "deleting") return { label: "Deleting", tone: "wait", busy: true };
  if (server.status === "suspended") return { label: "Stopped: out of credit", tone: "bad", busy: false };
  if (server.status === "failed") return { label: "Could not be made", tone: "bad", busy: false };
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

/** One port or a range, `tcp`. Null when it is not a port. */
export function portRule(text: string): Rule | null {
  const match = /^(\d{1,5})(?:-(\d{1,5}))?$/.exec(text.trim());
  if (!match) return null;
  const from = Number(match[1]), to = Number(match[2] ?? match[1]);
  return from >= 1 && to <= 65_535 && from <= to ? { protocol: "tcp", fromPort: from, toPort: to, sources: [] } : null;
}
