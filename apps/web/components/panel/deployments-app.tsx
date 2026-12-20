"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { ExternalLink, KeyRound, MessageSquare, Plus, RefreshCw, Trash2 } from "lucide-react";

import { AppBar } from "@/components/panel/app-bar";
import { Button } from "@tara/ui/ui/button";
import { Input } from "@tara/ui/ui/input";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { errorText } from "@/lib/api";
import {
  deploymentsClient as client,
  type CatalogApp,
  type Deployment,
  type DomainCheck,
  type Project,
  type Server,
} from "@/lib/deployments/client";
import { usePanelStore } from "@/stores/panel-store";
import { useWorkspaceStore } from "@/stores/workspace-store";

/** Tara Deployment in Orbit: pick an open-source app, press Deploy, and it runs on the person's own server with a
 * web address, a certificate and its secrets in the vault. The rules are in the core (`crates/deployments`). */
export function DeploymentsApp({ bar, onText }: { bar: HTMLElement | null; onText: (text: string) => void }) {
  const viewer = useWorkspaceStore((state) => state.viewer.status);
  const pathname = usePathname();
  if (viewer === "loading") return <p className="p-4 text-sm text-muted-foreground">Loading…</p>;
  if (viewer !== "user") return <p className="p-4 text-sm text-muted-foreground">
    <Link href={`/login?next=${encodeURIComponent(pathname)}`} className="text-foreground underline underline-offset-2">Sign in</Link> to deploy apps to your own server.
  </p>;
  return <Deployer bar={bar} onText={onText} />;
}

const button = "inline-flex min-h-10 items-center gap-1 rounded-md px-2 text-xs underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50";

function Deployer({ bar, onText }: { bar: HTMLElement | null; onText: (text: string) => void }) {
  const looking = usePanelStore((state) => state.active === "deployments");
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [servers, setServers] = useState<Server[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [again, setAgain] = useState(0);

  useEffect(() => {
    if (!looking) return;
    let stale = false;
    Promise.all([client.projects(), client.servers().catch(() => [] as Server[])]).then(
      ([p, s]) => { if (!stale) { setProjects(p); setServers(s); setProblem(null); } },
      (failure) => { if (!stale) { setProblem(errorText(failure)); setProjects([]); } },
    );
    return () => { stale = true; };
  }, [looking, again]);

  const project = projects?.find((each) => each.id === open);
  const crumbs = project
    ? [{ label: "Deployments", onSelect: () => setOpen(null) }, { label: project.name }]
    : [{ label: "Deployments" }];
  const menu = [
    { label: "Refresh", icon: RefreshCw, onSelect: () => setAgain((n) => n + 1) },
    { label: "Ask Tara to deploy something", icon: MessageSquare, onSelect: () => onText("Help me deploy an open-source app to my server.") },
  ];

  return <ScrollArea className="flex-1">
    <AppBar slot={bar} crumbs={crumbs} menu={menu} />
    <div className="@container mx-auto w-full max-w-3xl space-y-4 p-4">
      {problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : null}
      {projects === null ? <p className="text-sm text-muted-foreground">Loading…</p> : project
        ? <ProjectView project={project} server={servers.find((s) => s.id === project.serverId)} onGone={() => { setOpen(null); setAgain((n) => n + 1); }} />
        : <Projects projects={projects} servers={servers} onOpen={setOpen} onMade={(p) => { setOpen(p.id); setAgain((n) => n + 1); }} />}
    </div>
  </ScrollArea>;
}

function Projects({ projects, servers, onOpen, onMade }: { projects: Project[]; servers: Server[]; onOpen: (id: string) => void; onMade: (project: Project) => void }) {
  const running = servers.filter((s) => s.status === "active" && s.publicIp);
  const [name, setName] = useState("");
  const [server, setServer] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const chosen = server || running[0]?.id || "";

  const make = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setProblem(null);
    try { onMade(await client.createProject(name.trim(), chosen)); setName(""); }
    catch (failure) { setProblem(errorText(failure)); }
    finally { setBusy(false); }
  };

  return <>
    <p className="text-sm text-muted-foreground">Pick open-source apps and deploy them to your own server in one click. A project groups the apps that live on one server.</p>
    {problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : null}
    {projects.length ? <ul className="grid grid-cols-1 gap-3 @sm:grid-cols-2">
      {projects.map((p) => <li key={p.id}>
        <button type="button" onClick={() => onOpen(p.id)} className="flex min-h-10 w-full flex-col rounded-xl border border-border bg-card p-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <span className="text-sm font-medium">{p.name}</span>
          <span className="text-xs text-muted-foreground">{servers.find((s) => s.id === p.serverId)?.name ?? "Server"}</span>
        </button>
      </li>)}
    </ul> : null}
    <form onSubmit={make} className="space-y-2 rounded-xl border border-border p-3">
      <h3 className="text-sm font-medium">New project</h3>
      {running.length ? <div className="flex flex-wrap gap-2">
        <Input aria-label="Project name" placeholder="e.g. My website" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} className="min-w-0 flex-1 basis-40" />
        <select aria-label="Server" value={chosen} onChange={(e) => setServer(e.target.value)} className="min-h-10 rounded-md border border-border bg-background px-2 text-sm">
          {running.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.publicIp})</option>)}
        </select>
        <Button type="submit" disabled={busy || !name.trim()}><Plus aria-hidden="true" />Create</Button>
      </div> : <p className="text-xs text-muted-foreground">You need a running server first. Open the Servers app to rent one, then come back.</p>}
    </form>
  </>;
}

const LIVE = new Set(["queued", "deploying", "removing"]);
const label: Record<string, string> = { waiting: "Needs settings", queued: "Queued", deploying: "Deploying…", running: "Running", failed: "Failed", removing: "Removing…", removed: "Removed" };

function ProjectView({ project, server, onGone }: { project: Project; server?: Server; onGone: () => void }) {
  const [tab, setTab] = useState<"apps" | "catalog">("apps");
  const [items, setItems] = useState<Deployment[] | null>(null);
  const [catalog, setCatalog] = useState<CatalogApp[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const refresh = useCallback(() => setTick((n) => n + 1), []);

  useEffect(() => { client.catalog().then(setCatalog, (f) => setProblem(errorText(f))); }, []);
  useEffect(() => {
    let stale = false;
    client.deployments(project.id).then(
      (list) => { if (!stale) { setItems(list); setProblem(null); } },
      (f) => { if (!stale) setProblem(errorText(f)); },
    );
    return () => { stale = true; };
  }, [project.id, tick]);
  // While anything is being deployed, look again every few seconds.
  const busy = items?.some((d) => LIVE.has(d.status)) ?? false;
  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(refresh, 4000);
    return () => clearInterval(timer);
  }, [busy, refresh]);

  const archive = async () => {
    try { await client.archiveProject(project.id); onGone(); } catch (f) { setProblem(errorText(f)); }
  };

  return <>
    <div className="flex flex-wrap items-center gap-2">
      <p className="min-w-0 flex-1 text-xs text-muted-foreground">Server: {server ? `${server.name} · ${server.publicIp ?? server.status}` : "not found"}</p>
      <div role="tablist" className="flex gap-1">
        {(["apps", "catalog"] as const).map((t) => <button key={t} role="tab" aria-selected={tab === t} type="button" onClick={() => setTab(t)}
          className={`min-h-10 rounded-md px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring ${tab === t ? "bg-accent font-medium" : "text-muted-foreground"}`}>
          {t === "apps" ? `Your apps${items ? ` (${items.length})` : ""}` : "Add an app"}
        </button>)}
      </div>
    </div>
    {problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : null}
    {tab === "catalog"
      ? <Catalog catalog={catalog} projectId={project.id} onDeployed={(d) => { setTab("apps"); setPicked(d.missing?.length ? d.id : null); refresh(); }} />
      : items === null ? <p className="text-sm text-muted-foreground">Loading…</p>
        : !items.length ? <p className="text-sm text-muted-foreground">Nothing deployed yet. Choose <button type="button" className="underline underline-offset-2" onClick={() => setTab("catalog")}>Add an app</button>.</p>
          : <ul className="space-y-3">{items.map((d) => <li key={d.id}><DeploymentCard d={d} startOpen={picked === d.id} onChange={refresh} /></li>)}</ul>}
    {tab === "apps" && items?.length === 0 ? <Button variant="ghost" size="sm" onClick={() => void archive()}>Archive this project</Button> : null}
  </>;
}

function Catalog({ catalog, projectId, onDeployed }: { catalog: CatalogApp[]; projectId: string; onDeployed: (d: Deployment) => void }) {
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return catalog.filter((a) => !q || `${a.name} ${a.category} ${a.description}`.toLowerCase().includes(q));
  }, [catalog, query]);

  const deploy = async (app: CatalogApp) => {
    setBusy(app.id);
    setProblem(null);
    try { onDeployed(await client.deploy(projectId, app.id)); }
    catch (f) { setProblem(errorText(f)); }
    finally { setBusy(null); }
  };

  return <>
    <Input aria-label="Search apps" placeholder="Search apps: blog, automation, passwords…" maxLength={60} value={query} onChange={(e) => setQuery(e.target.value)} />
    {problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : null}
    <ul className="grid grid-cols-1 gap-3 @sm:grid-cols-2">
      {shown.map((a) => <li key={a.id} className="flex flex-col gap-1 rounded-xl border border-border bg-card p-3">
        <p className="text-sm font-medium">{a.name} <span className="text-xs font-normal text-muted-foreground">· {a.category}</span></p>
        <p className="flex-1 text-xs text-muted-foreground">{a.description}</p>
        <p className="text-xs text-muted-foreground">Needs about {a.minRamMb} MB of memory{a.variables.length ? ` · ${a.variables.length} secret${a.variables.length > 1 ? "s" : ""}` : ""}</p>
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Button size="sm" disabled={busy !== null} onClick={() => void deploy(a)}>{busy === a.id ? "Starting…" : "Deploy"}</Button>
          <a href={a.site} target="_blank" rel="noopener noreferrer" className={button}>Website <ExternalLink className="size-3.5" aria-hidden="true" /></a>
        </div>
      </li>)}
    </ul>
    {!shown.length ? <p className="text-sm text-muted-foreground">No app matches.</p> : null}
  </>;
}

function DeploymentCard({ d, startOpen, onChange }: { d: Deployment; startOpen: boolean; onChange: () => void }) {
  const [more, setMore] = useState(startOpen);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [logs, setLogs] = useState<string | null>(null);
  const [domain, setDomain] = useState(d.domain ?? "");
  const [check, setCheck] = useState<DomainCheck | null>(null);
  const [confirm, setConfirm] = useState(false);
  const go = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setProblem(null);
    try { await work(); onChange(); } catch (f) { setProblem(errorText(f)); } finally { setBusy(false); }
  };
  const working = LIVE.has(d.status);

  return <div className="space-y-2 rounded-xl border border-border bg-card p-3">
    <div className="flex flex-wrap items-center gap-2">
      <p className="min-w-0 flex-1 text-sm font-medium">{d.name}</p>
      <span className={`text-xs ${d.status === "failed" ? "text-destructive" : "text-muted-foreground"}`} role="status">{label[d.status] ?? d.status}</span>
    </div>
    {d.url && d.status === "running" ? <a href={d.url} target="_blank" rel="noopener noreferrer" className={button}>{d.url.replace("https://", "")} <ExternalLink className="size-3.5" aria-hidden="true" /></a> : null}
    {d.error ? <p className="text-xs text-destructive">{d.error}</p> : null}
    {d.status === "waiting" ? <p className="text-xs text-muted-foreground">It needs some settings before it can start. Set them below, then press Deploy.</p> : null}
    {d.status === "running" ? <p className="text-xs text-muted-foreground">The first visit can take a minute while the certificate is made.</p> : null}
    <div className="flex flex-wrap gap-1">
      <button type="button" className={button} onClick={() => setMore(!more)}>{more ? "Hide settings" : "Settings and domain"}</button>
      <button type="button" className={button} disabled={busy || working} onClick={() => void go(() => client.redeploy(d.id))}>{d.status === "running" ? "Deploy again" : "Deploy"}</button>
      <button type="button" className={button} onClick={() => void client.logs(d.id).then(setLogs, (f) => setProblem(errorText(f)))}>Logs</button>
      <button type="button" className={button} disabled={busy || working} onClick={() => setConfirm(true)}>Remove</button>
    </div>
    {problem ? <p role="alert" className="text-xs text-destructive">{problem}</p> : null}
    {logs !== null ? <pre className="max-h-64 overflow-auto rounded-md bg-muted p-2 text-xs whitespace-pre-wrap">{logs || "No output."}</pre> : null}
    {confirm ? <div role="alertdialog" aria-label="Remove this app" className="space-y-2 rounded-md border border-border p-2 text-xs">
      <p>Remove {d.name}? It stops, and its web address goes away.</p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void go(() => client.remove(d.id, false).then(() => setConfirm(false)))}>Remove, keep its data</Button>
        <Button size="sm" variant="destructive" disabled={busy} onClick={() => void go(() => client.remove(d.id, true).then(() => setConfirm(false)))}>Remove and erase data and secrets</Button>
        <Button size="sm" variant="ghost" onClick={() => setConfirm(false)}>Cancel</Button>
      </div>
    </div> : null}
    {more ? <div className="space-y-3 border-t border-border pt-2">
      <Secrets d={d} onChange={onChange} />
      <div className="space-y-1">
        <h4 className="text-xs font-medium">Your own domain</h4>
        <p className="text-xs text-muted-foreground">Point an A record for the domain at the server, check it, then connect it. {d.freeAddress ? `Until then the app is at ${d.freeAddress}.` : ""}</p>
        <div className="flex flex-wrap gap-2">
          <Input aria-label="Domain" placeholder="app.example.com" value={domain} onChange={(e) => { setDomain(e.target.value); setCheck(null); }} className="min-w-0 flex-1 basis-40 text-xs" autoComplete="off" spellCheck={false} />
          <Button size="sm" variant="outline" disabled={busy || !domain.trim()} onClick={() => void go(async () => setCheck(await client.checkDomain(d.id, domain.trim())))}>Check</Button>
          <Button size="sm" disabled={busy || !domain.trim() || working} onClick={() => void go(() => client.setDomain(d.id, domain.trim()))}>Connect</Button>
          {d.domain ? <Button size="sm" variant="ghost" disabled={busy || working} onClick={() => void go(() => { setDomain(""); return client.setDomain(d.id); })}>Disconnect</Button> : null}
        </div>
        {check ? <p className={`text-xs ${check.ready ? "" : "text-muted-foreground"}`}>
          {check.ready ? `${check.domain} points at the server. Press Connect.` : `${check.domain} does not point at ${check.serverAddress} yet${check.found.length ? ` (it points at ${check.found.join(", ")})` : ""}. ${check.instructions}`}
        </p> : null}
      </div>
    </div> : null}
  </div>;
}

function Secrets({ d, onChange }: { d: Deployment; onChange: () => void }) {
  const [name, setName] = useState("");
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const needed = (d.missing ?? []).filter((n) => !d.variables.some((v) => v.name === n));

  const save = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setProblem(null);
    try { await client.setEnv(d.id, name.trim().toUpperCase(), value); setName(""); setValue(""); onChange(); }
    catch (f) { setProblem(errorText(f)); }
    finally { setBusy(false); }
  };
  const drop = async (each: string) => {
    setBusy(true);
    try { await client.removeEnv(d.id, each); onChange(); } catch (f) { setProblem(errorText(f)); } finally { setBusy(false); }
  };

  return <div className="space-y-1">
    <h4 className="text-xs font-medium">Secrets</h4>
    <p className="text-xs text-muted-foreground">Kept sealed in your vault, never shown again and never given to Tara. A change takes effect at the next deploy.</p>
    {needed.length ? <p className="text-xs">Set: {needed.join(", ")}</p> : null}
    {problem ? <p role="alert" className="text-xs text-destructive">{problem}</p> : null}
    <ul className="divide-y divide-border rounded-md border border-border">
      {!d.variables.length ? <li className="px-3 py-2 text-xs text-muted-foreground">None yet.</li> : null}
      {d.variables.map((v) => <li key={v.name} className="flex items-center gap-2 px-3 py-1.5">
        <KeyRound aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        <code className="min-w-0 flex-1 truncate text-xs">{v.name}</code>
        <span className="text-xs text-muted-foreground" aria-hidden="true">••••••••</span>
        <Button variant="ghost" size="icon-sm" aria-label={`Remove ${v.name}`} disabled={busy} onClick={() => void drop(v.name)}><Trash2 aria-hidden="true" /></Button>
      </li>)}
    </ul>
    <form onSubmit={save} className="flex flex-wrap gap-2">
      <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="NAME" aria-label="Secret name" autoComplete="off" spellCheck={false} className="min-w-0 flex-1 basis-32 font-mono text-xs" />
      <Input value={value} onChange={(e) => setValue(e.target.value)} type="password" placeholder="Value" aria-label="Secret value" autoComplete="off" spellCheck={false} className="min-w-0 flex-1 basis-40 text-xs" />
      <Button type="submit" variant="outline" disabled={busy || !name.trim() || !value}><Plus aria-hidden="true" />Add</Button>
    </form>
  </div>;
}
