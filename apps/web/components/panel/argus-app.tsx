"use client";

import { useEffect, useRef, useState } from "react";
import { Archive, ArchiveRestore, Check, ImagePlus, Plus, RefreshCw, RotateCw, X } from "lucide-react";

import { AppBar } from "@/components/panel/app-bar";
import { useAct } from "@/components/panel/use-act";
import { Button } from "@tara/ui/ui/button";
import { Input } from "@tara/ui/ui/input";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { errorText } from "@/lib/api";
import { argusClient, MAX_PICTURE, type Alert, type Picture, type Project, type ProjectSummary, type TraceStep } from "@/lib/argus/client";
import { Observatory, StudioTimeline } from "@/components/panel/argus-studio";
import { usePanelStore } from "@/stores/panel-store";

type Bar = { bar: HTMLElement | null };

/**
 * ARGUS: places watched with pictures. Each picture is read by a model in the core (`crates/argus`) on the member's
 * credit; what it saw is listed, and a sure defect raises an alert the member approves or dismisses.
 */
export function ArgusApp({ bar }: Bar) {
  const [view, setView] = useState<"projects" | "alerts">("projects");
  const [open, setOpen] = useState<string | null>(null);
  if (open) return <OneProject key={open} id={open} bar={bar} onBack={() => setOpen(null)} />;
  return <section aria-label="ARGUS" className="flex min-h-0 flex-1 flex-col">
    {view === "projects"
      ? <Projects bar={bar} onOpen={setOpen} view={view} onView={setView} />
      : <Alerts bar={bar} onOpen={setOpen} view={view} onView={setView} />}
  </section>;
}

type Views = { view: "projects" | "alerts"; onView: (view: "projects" | "alerts") => void };
const VIEWS: ["projects" | "alerts", string][] = [["projects", "Projects"], ["alerts", "Alerts"]];

function Projects({ bar, onOpen, view, onView }: Bar & Views & { onOpen: (id: string) => void }) {
  const changed = usePanelStore((state) => state.changed);
  const [archived, setArchived] = useState(false);
  const [projects, setProjects] = useState<ProjectSummary[]>();
  const [loadProblem, setLoadProblem] = useState<string | null>(null);
  const [again, setAgain] = useState(0);
  const [making, setMaking] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const key = useRef(crypto.randomUUID());
  const { busy, problem, act } = useAct(() => setAgain((count) => count + 1));

  useEffect(() => {
    let live = true;
    argusClient.projects(archived).then(
      (list) => { if (live) { setProjects(list); setLoadProblem(null); } },
      (failure) => { if (live) setLoadProblem(errorText(failure)); },
    );
    return () => { live = false; };
  }, [archived, again, changed]);

  const create = () => act(async () => {
    const id = await argusClient.create(name, description, key.current);
    key.current = crypto.randomUUID();
    setName("");
    setDescription("");
    setMaking(false);
    onOpen(id);
  });

  return <>
    <AppBar
      slot={bar}
      crumbs={[{ label: archived ? "Archived projects" : "ARGUS" }]}
      views={{ value: view, options: VIEWS, onChange: onView }}
      menu={[
        { label: archived ? "Open projects" : "Archived projects", icon: archived ? ArchiveRestore : Archive, onSelect: () => setArchived(!archived) },
        { label: "Reload", icon: RefreshCw, onSelect: () => setAgain((count) => count + 1) },
      ]}
    >
      {!archived ? <Button type="button" size="sm" variant="accent" onClick={() => setMaking(true)} className="h-10 @md:h-8"><Plus aria-hidden="true" />New</Button> : null}
    </AppBar>
    <ScrollArea className="min-h-0 flex-1">
      <div className="flex flex-col gap-3 p-3">
        {making ? <form className="flex flex-col gap-2 rounded-lg border border-border p-3" onSubmit={(event) => { event.preventDefault(); void create(); }}>
          <Input autoFocus value={name} onChange={(event) => setName(event.target.value)} placeholder="What do you watch? e.g. Warehouse roof" maxLength={120} aria-label="Project name" />
          <textarea value={description} onChange={(event) => setDescription(event.target.value)} rows={3} maxLength={2000} aria-label="What counts as a defect"
            placeholder="What counts as a defect here (the model is told this): cracks, leaks, rust, blocked exits…"
            className="rounded-md border border-input bg-transparent px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring" />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" className="h-10 @md:h-8" onClick={() => setMaking(false)}>Cancel</Button>
            <Button type="submit" variant="accent" size="sm" className="h-10 @md:h-8" disabled={busy || !name.trim()}>Make project</Button>
          </div>
        </form> : null}
        {problem ?? loadProblem ? <p role="alert" className="text-sm text-destructive">{problem ?? loadProblem}</p> : null}
        {!projects && !loadProblem ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
        {projects?.length === 0 && !making ? <div className="flex flex-col items-start gap-2 py-6 text-sm text-muted-foreground">
          <p>{archived ? "No archived projects." : "Make a project for a place you watch, then add pictures of it. A model reads each one on your credit, lists what it sees, and raises an alert when it is sure something is wrong."}</p>
          {!archived ? <Button type="button" variant="accent" size="sm" className="h-10 @md:h-8" onClick={() => setMaking(true)}><Plus aria-hidden="true" />New project</Button> : null}
        </div> : null}
        <ul className="flex flex-col gap-2">
          {projects?.map((project) => <li key={project.id}>
            <button type="button" onClick={() => onOpen(project.id)}
              className="flex min-h-10 w-full flex-col gap-1 rounded-lg border border-border bg-transparent p-3 text-left outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring">
              <span className="flex w-full items-center gap-2">
                <span className="min-w-0 flex-1 truncate text-sm font-medium">{project.name}</span>
                {project.pendingAlerts > 0 ? <span className="rounded-pill bg-destructive/15 px-2 py-0.5 text-xs text-destructive">{project.pendingAlerts} to review</span> : null}
              </span>
              <span className="text-xs text-muted-foreground">{project.pictures} {project.pictures === 1 ? "picture" : "pictures"}{project.description ? ` · ${project.description}` : ""}</span>
            </button>
          </li>)}
        </ul>
      </div>
    </ScrollArea>
  </>;
}

function Alerts({ bar, onOpen, view, onView }: Bar & Views & { onOpen: (id: string) => void }) {
  const changed = usePanelStore((state) => state.changed);
  const [status, setStatus] = useState<Alert["status"]>("pending");
  const [alerts, setAlerts] = useState<Alert[]>();
  const [loadProblem, setLoadProblem] = useState<string | null>(null);
  const [again, setAgain] = useState(0);
  const { busy, problem, act } = useAct(() => setAgain((count) => count + 1));

  useEffect(() => {
    let live = true;
    argusClient.alerts(status).then(
      (list) => { if (live) { setAlerts(list); setLoadProblem(null); } },
      (failure) => { if (live) setLoadProblem(errorText(failure)); },
    );
    return () => { live = false; };
  }, [status, again, changed]);

  return <>
    <AppBar
      slot={bar}
      crumbs={[{ label: "ARGUS" }]}
      views={{ value: view, options: VIEWS, onChange: onView }}
      menu={[
        { label: "To review", icon: Check, onSelect: () => setStatus("pending") },
        { label: "Approved", icon: Check, onSelect: () => setStatus("approved") },
        { label: "Dismissed", icon: X, onSelect: () => setStatus("dismissed") },
        { label: "Reload", icon: RefreshCw, onSelect: () => setAgain((count) => count + 1), separated: true },
      ]}
    />
    <ScrollArea className="min-h-0 flex-1">
      <div className="flex flex-col gap-2 p-3">
        <p className="text-xs text-muted-foreground">{status === "pending" ? "Alerts to review" : status === "approved" ? "Approved alerts" : "Dismissed alerts"}</p>
        {problem ?? loadProblem ? <p role="alert" className="text-sm text-destructive">{problem ?? loadProblem}</p> : null}
        {!alerts && !loadProblem ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
        {alerts?.length === 0 ? <p className="py-6 text-sm text-muted-foreground">Nothing here.</p> : null}
        {alerts?.map((alert) => <AlertCard key={alert.id} alert={alert} busy={busy} showProject onProject={() => onOpen(alert.project)}
          onReview={(decision) => act(() => argusClient.review(alert.id, decision))} />)}
      </div>
    </ScrollArea>
  </>;
}

const SEVERITY: Record<Alert["severity"], string> = {
  high: "bg-destructive/15 text-destructive",
  medium: "bg-secondary text-secondary-foreground",
  low: "bg-muted text-muted-foreground",
};

function AlertCard({ alert, busy, showProject, onProject, onReview }: {
  alert: Alert; busy: boolean; showProject?: boolean; onProject?: () => void; onReview: (decision: "approved" | "dismissed") => void;
}) {
  return <article className="flex gap-3 rounded-lg border border-border p-3">
    <Thumbnail upload={alert.upload} className="size-16 shrink-0" />
    <div className="flex min-w-0 flex-1 flex-col gap-1">
      <div className="flex items-center gap-2">
        <h3 className="min-w-0 flex-1 truncate text-sm font-medium">{alert.title}</h3>
        <span className={`rounded-pill px-2 py-0.5 text-xs ${SEVERITY[alert.severity]}`}>{alert.severity} · {alert.confidence}%</span>
      </div>
      {alert.description ? <p className="text-xs text-muted-foreground">{alert.description}</p> : null}
      {showProject ? <button type="button" onClick={onProject} className="self-start bg-transparent text-xs text-muted-foreground underline-offset-2 hover:underline">{alert.projectName}</button> : null}
      {alert.status === "pending" ? <div className="flex gap-2 pt-1">
        <Button type="button" size="sm" variant="accent" className="h-10 @md:h-8" disabled={busy} onClick={() => onReview("approved")}><Check aria-hidden="true" />Approve</Button>
        <Button type="button" size="sm" variant="outline" className="h-10 @md:h-8" disabled={busy} onClick={() => onReview("dismissed")}><X aria-hidden="true" />Dismiss</Button>
      </div> : <p className="text-xs text-muted-foreground">{alert.status === "approved" ? "Approved" : "Dismissed"}{alert.note ? `: ${alert.note}` : ""}</p>}
    </div>
  </article>;
}

function OneProject({ id, bar, onBack }: Bar & { id: string; onBack: () => void }) {
  const changed = usePanelStore((state) => state.changed);
  const [project, setProject] = useState<Project>();
  const [loadProblem, setLoadProblem] = useState<string | null>(null);
  const [again, setAgain] = useState(0);
  const [sending, setSending] = useState(0);
  const [steps, setSteps] = useState<TraceStep[]>([]);
  const [tab, setTab] = useState<"pictures" | "observatory">("pictures");
  const [selected, setSelected] = useState<string | null>(null);
  const files = useRef<HTMLInputElement>(null);
  const reload = () => setAgain((count) => count + 1);
  const { busy, problem, act } = useAct(reload);
  const working = project?.pictures.some((picture) => picture.status === "queued" || picture.status === "reading") ?? false;

  useEffect(() => {
    let live = true;
    argusClient.project(id).then(
      (found) => { if (live) { setProject(found); setLoadProblem(null); } },
      (failure) => { if (live) setLoadProblem(errorText(failure)); },
    );
    return () => { live = false; };
  }, [id, again, changed]);

  useEffect(() => {
    let live = true;
    argusClient.trace(id).then((list) => { if (live) setSteps(list); }, () => undefined);
    return () => { live = false; };
  }, [id, again, changed]);

  // Pictures being read are looked at again every few seconds until they are done.
  useEffect(() => {
    if (!working) return;
    const timer = setTimeout(reload, 3000);
    return () => clearTimeout(timer);
  }, [working, project]);

  const add = (chosen: FileList | null) => {
    const list = Array.from(chosen ?? []);
    if (!list.length) return;
    void act(async () => {
      const big = list.find((file) => file.size > MAX_PICTURE);
      if (big) throw new Error(`${big.name} is larger than 8 MB`);
      setSending(list.length);
      try {
        for (const file of list) {
          await argusClient.add(id, file);
          setSending((count) => count - 1);
        }
      } finally {
        setSending(0);
        if (files.current) files.current.value = "";
      }
    });
  };

  const pending = project?.alerts.filter((alert) => alert.status === "pending") ?? [];
  return <section aria-label="ARGUS project" className="flex min-h-0 flex-1 flex-col">
    <AppBar
      slot={bar}
      crumbs={[{ label: "ARGUS", onSelect: onBack }, { label: project?.name ?? "Project" }]}
      menu={project ? [
        { label: "Reload", icon: RefreshCw, onSelect: reload },
        project.archived
          ? { label: "Bring back", icon: ArchiveRestore, onSelect: () => act(() => argusClient.change(id, { archived: false })) }
          : { label: "Archive", icon: Archive, onSelect: () => act(async () => { await argusClient.change(id, { archived: true }); onBack(); }), separated: true },
      ] : []}
    >
      {project && !project.archived ? <Button type="button" size="sm" variant="accent" className="h-10 @md:h-8" disabled={busy} onClick={() => files.current?.click()}>
        <ImagePlus aria-hidden="true" />{sending ? `Sending ${sending}…` : "Add pictures"}
      </Button> : null}
    </AppBar>
    <input ref={files} type="file" accept="image/jpeg,image/png,image/webp,image/gif" multiple hidden onChange={(event) => add(event.target.files)} />
    <ScrollArea className="min-h-0 flex-1">
      <div className="flex flex-col gap-4 p-3">
        {problem ?? loadProblem ? <p role="alert" className="text-sm text-destructive">{problem ?? loadProblem}</p> : null}
        {!project && !loadProblem ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
        {project?.description ? <p className="text-sm text-muted-foreground">{project.description}</p> : null}
        {pending.length ? <div className="flex flex-col gap-2">
          <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">To review</h3>
          {pending.map((alert) => <AlertCard key={alert.id} alert={alert} busy={busy} onReview={(decision) => act(() => argusClient.review(alert.id, decision))} />)}
        </div> : null}
        {project ? <div role="tablist" aria-label="Studio" className="flex gap-1 border-b border-border">
          {(["pictures", "observatory"] as const).map((name) => <button key={name} type="button" role="tab" aria-selected={tab === name} onClick={() => setTab(name)}
            className={`h-10 border-b-2 px-3 text-sm capitalize @md:h-8 ${tab === name ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"}`}>{name}</button>)}
        </div> : null}
        {project && tab === "observatory" ? <Observatory steps={steps} selected={selected} /> : null}
        {project && tab === "pictures" ? <div className="flex flex-col gap-2">
          <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">Pictures</h3>
          {project.pictures.length === 0 ? <p className="text-sm text-muted-foreground">No pictures yet. Add some: each is read by a model on your credit, which takes a few seconds.</p> : null}
          <ul className="grid grid-cols-1 gap-2 @lg:grid-cols-2">
            {project.pictures.filter((picture) => !selected || picture.id === selected).map((picture) => <PictureCard key={picture.id} picture={picture} busy={busy} onRetry={() => act(() => argusClient.retry(picture.id))} />)}
          </ul>
        </div> : null}
      </div>
    </ScrollArea>
    {project ? <StudioTimeline pictures={project.pictures} steps={steps} selected={selected} onSelect={setSelected} /> : null}
  </section>;
}

function PictureCard({ picture, busy, onRetry }: { picture: Picture; busy: boolean; onRetry: () => void }) {
  return <li className="flex flex-col gap-2 rounded-lg border border-border p-2">
    <Thumbnail upload={picture.id} className="aspect-video w-full" />
    <div className="flex items-center gap-2 text-xs">
      <span className="min-w-0 flex-1 truncate text-muted-foreground" title={picture.name}>{picture.name}</span>
      <span className={picture.status === "failed" ? "text-destructive" : "text-muted-foreground"}>
        {picture.status === "queued" ? "Waiting" : picture.status === "reading" ? "Reading…" : picture.status === "failed" ? "Failed" : "Read"}
      </span>
    </div>
    {picture.status === "failed" ? <div className="flex items-center gap-2">
      <p className="min-w-0 flex-1 text-xs text-destructive">{picture.error}</p>
      <Button type="button" size="sm" variant="outline" className="h-10 @md:h-8" disabled={busy} onClick={onRetry}><RotateCw aria-hidden="true" />Try again</Button>
    </div> : null}
    {picture.summary ? <p className="text-sm">{picture.summary}</p> : null}
    {picture.observations.length ? <ul className="flex flex-wrap gap-1">
      {picture.observations.map((seen) => <li key={seen.id} title={seen.description}
        className={`rounded-pill px-2 py-0.5 text-xs ${seen.kind === "defect" ? "bg-destructive/10 text-destructive" : "bg-muted text-muted-foreground"}`}>
        {seen.label} {seen.confidence}%
      </li>)}
    </ul> : picture.status === "done" ? <p className="text-xs text-muted-foreground">Nothing notable seen.</p> : null}
  </li>;
}

/** Pictures are the member's own and need their sign-in, so they are fetched and shown from memory. */
function Thumbnail({ upload, className }: { upload: string; className: string }) {
  const [address, setAddress] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    let made: string | null = null;
    argusClient.picture(upload).then((url) => {
      made = url;
      if (live) setAddress(url);
      else URL.revokeObjectURL(url);
    }, () => undefined);
    return () => {
      live = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [upload]);
  return address
    // eslint-disable-next-line @next/next/no-img-element -- a local blob address, not something Next can optimise
    ? <img src={address} alt="" className={`${className} rounded-md bg-muted object-cover`} />
    : <div className={`${className} rounded-md bg-muted`} aria-hidden="true" />;
}
