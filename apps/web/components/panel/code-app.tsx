"use client";

/** Code projects. A list of projects (search, one Add New), importing a repository from GitHub in one click, and a
 * project page (Overview, Files, Preview). A machine starts only when the person presses Run in Preview; its price is
 * shown first. The work itself happens in chat, where Tara uses the machine. Every rule is the core's (`crates/code`). */
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";

import { Archive, Clock, FileDiff, Files, FolderGit2, GitBranch, MessageSquare, Monitor } from "lucide-react";
import { Button } from "@tara/ui/ui/button";
import { Input } from "@tara/ui/ui/input";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { errorText } from "@/lib/api";
import { authorization, failure } from "@/lib/core";
import { appsClient } from "@/lib/orbit/apps-client";
import { usePanelStore } from "@/stores/panel-store";
import { useEditorStore } from "@/stores/editor-store";
import { CodeEditor } from "@/components/panel/code-editor";
import { CodeSideChat } from "@/components/panel/code-side-chat";
import { CodeEnv } from "@/components/panel/code-env";
import { BranchMenu, ChangesPanel, total, useGit, type Changes } from "@/components/panel/code-git";

type Project = {
  id: string;
  name: string;
  size: string;
  home: "snapshot" | "github" | "pause";
  repo: string | null;
  branch: string | null;
  sandboxId: string | null;
  state: "running" | "paused" | "closed";
  snapshotBytes: number | null;
  savedAt: string | null;
  archived: boolean;
};
type Size = { name: string; cpuCount: number; memoryMb: number; usdPerHour: number };
type Listing = { projects: Project[]; sizes: Size[]; available: boolean };
type Repo = { name: string; private: boolean; defaultBranch: string; pushedAt: string | null };

const ago = (iso: string | null) => {
  if (!iso) return "never";
  const minutes = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  if (minutes < 60 * 24) return `${Math.round(minutes / 60)}h ago`;
  return `${Math.round(minutes / 60 / 24)}d ago`;
};

/** What the row says about GitHub: only a project kept on GitHub has anything to say. */
function status(project: Project, changes?: Changes): { label: string; good: boolean } {
  if (project.home !== "github") return { label: "No GitHub", good: false };
  if (changes && !changes.empty) {
    const count = total(changes);
    if (count > 0) return { label: `${count} to commit`, good: false };
    return changes.onGitHub ? { label: "Synced", good: true } : { label: "Not on GitHub", good: false };
  }
  return project.savedAt ? { label: "Synced", good: true } : { label: "Not pushed", good: false };
}

function SummaryRow({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return <div className="flex min-h-10 items-center gap-3 rounded-lg px-1 text-sm">
    <span className="flex size-5 shrink-0 items-center justify-center text-muted-foreground [&_svg]:size-4">{icon}</span>
    <span className="w-24 shrink-0 text-muted-foreground">{label}</span>
    <span className="min-w-0 flex-1 truncate" title={value}>{value}</span>
  </div>;
}

function Pill({ project, changes }: { project: Project; changes?: Changes }) {
  const { label, good } = status(project, changes);
  return <span className={`inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-xs ${good ? "bg-accent/15 text-accent" : "bg-muted text-muted-foreground"}`}>
    <span className={`size-1.5 rounded-full ${good ? "bg-accent" : "bg-muted-foreground"}`} />
    {label}
  </span>;
}

/** `owner/name` from a repository name or a github.com address; undefined if it is neither. */
function repoOf(text: string): string | undefined {
  const match = text.trim().match(/^(?:https?:\/\/github\.com\/)?([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/);
  return match ? `${match[1]}/${match[2]}` : undefined;
}

export function CodeApp({ onText }: { onText: (text: string) => void }) {
  const [listing, setListing] = useState<Listing>();
  const [error, setError] = useState<string>();
  const [adding, setAdding] = useState<"menu" | "import" | "blank">();
  const launch = usePanelStore((state) => state.launch);
  const showEditor = useEditorStore((state) => state.show);
  // A project opens in the Editor app, where any number stay open as tabs.
  const setOpenId = (id: string) => { showEditor(id, listing?.projects.find((project) => project.id === id)?.name); launch("editor"); };
  const [query, setQuery] = useState("");
  const preview = usePanelStore((state) => state.preview);
  const setPreview = usePanelStore((state) => state.setPreview);

  const load = useCallback(async () => {
    try {
      setListing((await appsClient.run("code", "list", {}, { key: crypto.randomUUID() })).result as Listing);
    } catch (problem) {
      setError(errorText(problem));
    }
  }, []);
  useEffect(() => {
    let stale = false;
    appsClient.run("code", "list", {}, { key: crypto.randomUUID() }).then(
      (found) => { if (!stale) setListing(found.result as Listing); },
      (problem) => { if (!stale) setError(errorText(problem)); },
    );
    return () => { stale = true; };
  }, []);

  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return (listing?.projects ?? []).filter((project) => !needle || `${project.name} ${project.repo ?? ""}`.toLowerCase().includes(needle));
  }, [listing, query]);

  // A page Tara started shows first, on the project it belongs to if there is one.
  if (preview) {
    const project = listing?.projects.find((other) => other.sandboxId === preview.sandboxId);
    return <CodeEditor key={`${preview.sandboxId}:${preview.port}`} projectId={project?.id} sandboxId={preview.sandboxId} name={project?.name ?? "Machine"} startOnPage={preview.port}
      onBack={() => { setPreview(null); void load(); }} onAsk={onText} />;
  }

  const added = async () => { setAdding(undefined); await load(); };

  return <ScrollArea className="min-h-0 flex-1">
    <div className="space-y-3 p-4">
      <div className="flex gap-2">
        <Input aria-label="Search projects" placeholder="Search projects" value={query} onChange={(event) => setQuery(event.target.value)} />
        <Button variant="accent" disabled={!listing} aria-expanded={adding === "menu"} onClick={() => setAdding(adding ? undefined : "menu")}>Add New</Button>
      </div>
      {adding === "menu"
        ? <div className="flex flex-col overflow-hidden rounded-xl border border-border bg-card text-sm">
          <button type="button" className="px-3 py-2.5 text-left hover:bg-muted" onClick={() => setAdding("import")}>Import from GitHub</button>
          <button type="button" className="border-t border-border px-3 py-2.5 text-left hover:bg-muted" onClick={() => setAdding("blank")}>Blank project</button>
        </div>
        : null}
      {adding === "import" && listing
        ? <ImportPanel projects={listing.projects} size={listing.sizes[0]?.name ?? "small"} onDone={added} onOpen={(id) => { setAdding(undefined); setOpenId(id); }} onCancel={() => setAdding(undefined)} />
        : null}
      {adding === "blank" && listing
        ? <BlankPanel size={listing.sizes[0]?.name ?? "small"} onDone={added} onCancel={() => setAdding(undefined)} />
        : null}
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      {!listing && !error ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
      {listing && !listing.available ? <p className="text-sm text-muted-foreground">Machines are off on this server.</p> : null}
      {shown.length
        ? <div role="table" aria-label="Projects" className="@container">
          <div role="row" className="hidden grid-cols-[minmax(0,1fr)_8rem_5rem] gap-4 border-b border-border px-3 pb-2 text-xs text-muted-foreground @lg:grid">
            <span role="columnheader">Project</span><span role="columnheader">Status</span><span role="columnheader" className="text-right">Updated</span>
          </div>
          {shown.map((project) => {
            const github = project.home === "github";
            const { good } = status(project);
            return <button key={project.id} type="button" role="row" onClick={() => setOpenId(project.id)} aria-label={`Open ${project.name}`} className="group grid w-full cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-0.5 border-b border-border px-3 py-3 text-left outline-none transition-colors hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring @lg:grid-cols-[minmax(0,1fr)_8rem_5rem]">
              <span role="cell" className="flex min-w-0 items-center gap-3">
                <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-lg border border-border bg-muted/50 text-muted-foreground group-hover:text-foreground">{github ? <FolderGit2 className="size-4" /> : <Files className="size-4" />}</span>
                <span className="min-w-0">
                  <span className="block truncate text-sm font-semibold text-foreground underline-offset-4 group-hover:underline">{project.name}</span>
                  <span className={`block truncate text-xs text-muted-foreground ${github ? "font-mono" : ""}`}>{github ? `${project.repo} · ${project.branch ?? "tara"}` : "Kept by Tara"}</span>
                </span>
              </span>
              <span role="cell" className="flex items-center justify-end gap-1.5 text-xs text-muted-foreground @lg:justify-start"><span className={`size-1.5 rounded-full ${good ? "bg-accent" : "bg-muted-foreground/50"}`} />{status(project).label}</span>
              <span role="cell" className="hidden text-right text-xs tabular-nums text-muted-foreground @lg:block">{ago(project.savedAt)}</span>
            </button>;
          })}
        </div>
        : null}
      {listing && !listing.projects.length ? <p className="text-sm text-muted-foreground">No projects yet. Add New, or ask Tara to make one.</p> : null}
      {listing && listing.projects.length && !shown.length ? <p className="text-sm text-muted-foreground">No project matches.</p> : null}
    </div>
  </ScrollArea>;
}

/** The Editor app: every open project is a tab named after it, each kept alive with its own branch, changes and machine. */
export function EditorApp({ onText }: { onText: (text: string) => void }) {
  const [listing, setListing] = useState<Listing>();
  const [error, setError] = useState<string>();
  const { open, active, show, close } = useEditorStore();
  const launch = usePanelStore((state) => state.launch);
  const load = useCallback(async () => {
    try {
      setListing((await appsClient.run("code", "list", {}, { key: crypto.randomUUID() })).result as Listing);
    } catch (problem) {
      setError(errorText(problem));
    }
  }, []);
  useEffect(() => {
    let stale = false;
    appsClient.run("code", "list", {}, { key: crypto.randomUUID() }).then(
      (found) => { if (!stale) setListing(found.result as Listing); },
      (problem) => { if (!stale) setError(errorText(problem)); },
    );
    return () => { stale = true; };
  }, []);

  const tabs = open.flatMap((id) => listing?.projects.find((project) => project.id === id) ?? []);
  if (!open.length) return <div className="grid min-h-64 flex-1 place-items-center p-4 text-center text-sm text-muted-foreground">
    <div className="space-y-3">
      <p>No project is open. Open one from Code projects; open as many as you like and switch between them here.</p>
      <Button variant="accent" onClick={() => launch("code")}>Code projects</Button>
    </div>
  </div>;

  return <div className="flex min-h-0 flex-1 flex-col">
    <div role="tablist" aria-label="Open projects" className="flex shrink-0 overflow-x-auto border-b border-border">
      {tabs.map((project) => <span key={project.id} className={`flex shrink-0 items-center border-b-2 ${active === project.id ? "border-foreground" : "border-transparent"}`}>
        <button type="button" role="tab" aria-selected={active === project.id} onClick={() => show(project.id)}
          className={`max-w-40 truncate py-2 pl-3 text-sm ${active === project.id ? "font-medium" : "text-muted-foreground"}`}>{project.name}</button>
        <button type="button" aria-label={`Close ${project.name}`} onClick={() => close(project.id)} className="px-2 py-2 text-muted-foreground hover:text-foreground">×</button>
      </span>)}
      <button type="button" aria-label="Open another project" onClick={() => launch("code")} className="shrink-0 px-3 py-2 text-muted-foreground hover:text-foreground">+</button>
    </div>
    {error ? <p role="alert" className="px-3 py-2 text-sm text-destructive">{error}</p> : null}
    {listing ? tabs.map((project) => <div key={project.id} className={active === project.id ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
      <ProjectPage project={project} sizes={listing.sizes} onBack={() => close(project.id)} onChanged={load} onText={onText} />
    </div>) : <p className="p-4 text-sm text-muted-foreground">Loading…</p>}
  </div>;
}

/** Makes a project and tells the screen. */
async function create(input: { name: string; size: string; home: Project["home"]; repo?: string; branch?: string }) {
  await appsClient.run("code", "create", input, { key: crypto.randomUUID() });
}

function BlankPanel({ size, onDone, onCancel }: { size: string; onDone: () => void; onCancel: () => void }) {
  const [name, setName] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      await create({ name: name.trim(), size, home: "snapshot" });
      onDone();
    } catch (problem) {
      setError(errorText(problem));
    } finally {
      setBusy(false);
    }
  };
  return <form onSubmit={submit} className="space-y-2 rounded-xl border border-border p-3">
    <p className="text-sm font-medium">Blank project</p>
    <Input required maxLength={80} placeholder="Name" value={name} onChange={(event) => setName(event.target.value)} />
    {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
    <div className="flex gap-2">
      <Button type="submit" variant="accent" disabled={busy || !name.trim()}>{busy ? "Making…" : "Make project"}</Button>
      <Button type="button" variant="ghost" onClick={onCancel}>Cancel</Button>
    </div>
  </form>;
}

/** Your GitHub repositories, found with the GitHub connector. One press of Import makes the project. */
function ImportPanel({ projects, size, onDone, onOpen, onCancel }: { projects: Project[]; size: string; onDone: () => void; onOpen: (id: string) => void; onCancel: () => void }) {
  const [query, setQuery] = useState("");
  const [url, setUrl] = useState("");
  const [repos, setRepos] = useState<Repo[]>();
  const [problem, setProblem] = useState<string>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState<string>();
  const [again, setAgain] = useState(0);

  useEffect(() => {
    let stale = false;
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(`/v1/connectors/github/repos?q=${encodeURIComponent(query)}`, { headers: await authorization() });
        if (!response.ok) throw await failure(response);
        const body = (await response.json()) as { repos: Repo[] };
        if (!stale) { setRepos(body.repos); setProblem(undefined); }
      } catch (caught) {
        if (!stale) setProblem(errorText(caught));
      }
    }, 250);
    return () => { stale = true; clearTimeout(timer); };
  }, [query, again]);

  const existing = (repo: string) => projects.find((project) => project.repo?.toLowerCase() === repo.toLowerCase());
  const bring = async (repo: string) => {
    setBusy(repo);
    setError(undefined);
    try {
      await create({ name: repo.split("/")[1] ?? repo, size, home: "github", repo });
      onDone();
    } catch (caught) {
      setError(errorText(caught));
    } finally {
      setBusy(undefined);
    }
  };
  const fromUrl = repoOf(url);

  return <div className="space-y-3 rounded-xl border border-border p-3">
    <div className="flex items-center justify-between">
      <p className="text-sm font-medium">Import from GitHub</p>
      <Button size="sm" variant="ghost" onClick={onCancel}>Cancel</Button>
    </div>
    <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); if (fromUrl) void bring(fromUrl); }}>
      <Input aria-label="Repository address" placeholder="https://github.com/owner/repo" value={url} onChange={(event) => setUrl(event.target.value)} />
      <Button type="submit" variant="outline" disabled={!fromUrl || !!busy}>Import</Button>
    </form>
    {problem
      ? <p className="text-xs text-muted-foreground">Can&apos;t list your repositories: {problem} Connect GitHub in Connectors, or paste an address above.</p>
      : <>
        <div className="flex gap-2">
          <Input aria-label="Search your repositories" placeholder="Search your repos" value={query} onChange={(event) => setQuery(event.target.value)} />
          <Button variant="outline" onClick={() => { setRepos(undefined); setAgain((count) => count + 1); }}>Refresh</Button>
        </div>
        {!repos ? <p className="text-xs text-muted-foreground">Loading…</p> : null}
        {repos && !repos.length ? <p className="text-xs text-muted-foreground">No repository matches.</p> : null}
        {repos?.length
          ? <ul className="max-h-72 divide-y divide-border overflow-y-auto rounded-lg border border-border">
            {repos.map((repo) => {
              const have = existing(repo.name);
              return <li key={repo.name} className="flex items-center gap-2 px-2 py-2 text-sm">
                <span className="min-w-0 flex-1 truncate font-medium">{repo.name}</span>
                <span className="text-xs text-muted-foreground">{repo.private ? "private" : "public"} · {ago(repo.pushedAt)}</span>
                {have
                  ? <Button size="sm" variant="outline" onClick={() => onOpen(have.id)}>Open</Button>
                  : <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void bring(repo.name)}>{busy === repo.name ? "Importing…" : "Import"}</Button>}
              </li>;
            })}
          </ul>
          : null}
      </>}
    {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
    <p className="text-xs text-muted-foreground">Tara works on its own branch, <code>tara</code>, and never pushes to yours.</p>
  </div>;
}

type Tab = "overview" | "files" | "preview" | "chat";

function ProjectPage({ project, sizes, onBack, onChanged, onText }: { project: Project; sizes: Size[]; onBack: () => void; onChanged: () => Promise<void>; onText: (text: string) => void }) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const [tab, setTab] = useState<Tab>("overview");
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();
  const price = sizes.find((size) => size.name === project.size);
  const branch = project.branch ?? "tara";
  const git = useGit(project.id, project.home === "github", branch, onChanged);

  const act = async (action: "open" | "save" | "close" | "archive", yes = false) => {
    setBusy(action);
    setError(undefined);
    try {
      const input = action === "archive" ? { projectId: project.id, archived: true } : { projectId: project.id };
      await appsClient.run("code", action, input, { yes, key: crypto.randomUUID() });
      await onChanged();
      if (action === "archive") onBack();
    } catch (problem) {
      setError(errorText(problem));
    } finally {
      setBusy(undefined);
    }
  };

  return <div className="flex min-h-0 flex-1 flex-col">
    <div className="flex flex-wrap items-center gap-x-2 border-b border-border px-2">
      <div role="tablist" className="flex min-w-0 flex-1 gap-1">
        {(["overview", "files", "preview", "chat"] as const).map((each) => <button key={each} type="button" role="tab" aria-selected={tab === each} onClick={() => setTab(each)}
          className={`border-b-2 px-3 py-3 text-sm capitalize ${tab === each ? "border-foreground font-medium" : "border-transparent text-muted-foreground"}`}>{each === "chat" ? "Side chat" : each}</button>)}
      </div>
      <div ref={setSlot} className="contents" />
      <Pill project={project} changes={git.changes} />
      {project.home === "github" ? <BranchMenu git={git} current={branch} /> : null}
    </div>
    {error ? <p role="alert" className="px-3 py-2 text-sm text-destructive">{error}</p> : null}
    {git.error ? <p role="alert" className="px-3 py-2 text-sm text-destructive">{git.error}</p> : null}
    {git.busy === "switch" ? <p role="status" className="px-3 py-2 text-xs text-muted-foreground">Switching branch and loading its files. This can take several seconds.</p> : null}

    {tab === "overview"
      ? <ScrollArea className="min-h-0 flex-1">
        <div className="space-y-4 p-4 text-sm">
          <section aria-label="Summary" className="space-y-1">
            <h3 className="px-1 pb-1 text-sm font-medium">Summary</h3>
            {project.home === "github"
              ? <SummaryRow icon={<FileDiff aria-hidden="true" />} label="Changes" value={git.changes ? (total(git.changes) ? `${total(git.changes)} files changed: ${git.changes.added.length} added, ${git.changes.modified.length} edited, ${git.changes.deleted.length} removed` : "None, matches GitHub") : "Checking…"} />
              : null}
            <SummaryRow icon={<FolderGit2 aria-hidden="true" />} label="Kept" value={project.home === "github" ? `On GitHub: ${project.repo}` : project.home === "pause" ? "By pausing its machine" : "By Tara, as a snapshot"} />
            {project.home === "github" ? <SummaryRow icon={<GitBranch aria-hidden="true" />} label="Branch" value={branch} /> : null}
            <SummaryRow icon={<Clock aria-hidden="true" />} label={project.home === "github" ? "Last pushed" : "Last saved"} value={project.savedAt ? ago(project.savedAt) : project.home === "github" ? "Not pushed to GitHub yet" : "Never"} />
            <SummaryRow icon={<Monitor aria-hidden="true" />} label="Machine" value={project.state === "running" ? "Running" : "Off, nothing is charged"} />
          </section>
          <div className="flex flex-wrap gap-2">
            <Button variant="accent" onClick={() => onText(`Work on my code project "${project.name}" (${project.id}): `)}><MessageSquare aria-hidden="true" />Work on it with Tara</Button>
            <Button variant="outline" onClick={() => setTab("files")}><Files aria-hidden="true" />Files</Button>
          </div>
          {project.home === "github" ? <ChangesPanel git={git} branch={branch} /> : null}
          <CodeEnv projectId={project.id} running={project.state === "running"} />
          <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
            <ArchiveConfirm disabled={!!busy} onYes={() => act("archive", true)} />
          </div>
        </div>
      </ScrollArea>
      : null}

    {tab === "files"
      ? <CodeEditor key={`files:${project.id}`} embedded="files" actionsSlot={slot} github={project.home === "github"} projectId={project.id} sandboxId={null} name={project.name} onBack={() => setTab("overview")} onAsk={onText} />
      : null}

    {tab === "chat" ? <CodeSideChat key={`chat:${project.id}`} projectId={project.id} name={project.name} /> : null}

    {tab === "preview"
      ? project.state === "running" && project.sandboxId
        ? <CodeEditor key={`run:${project.id}`} embedded="run" projectId={project.id} sandboxId={project.sandboxId} name={project.name} onBack={() => setTab("overview")} onAsk={onText}
          extra={<>
            <span className="text-xs text-muted-foreground">{price ? `$${price.usdPerHour}/h` : "On"}</span>
            {project.home !== "pause" ? <Button size="sm" variant="outline" disabled={!!busy} onClick={() => act("save")}>Save</Button> : null}
            <Button size="sm" variant="outline" disabled={!!busy} onClick={() => act("close")}>Stop</Button>
          </>} />
        : <div className="grid min-h-64 place-items-center p-4">
          <Button variant="accent" disabled={!!busy} onClick={() => act("open", true)}>{busy === "open" ? "Starting…" : "Start preview"}</Button>
        </div>
      : null}
  </div>;
}

function ArchiveConfirm({ disabled, onYes }: { disabled: boolean; onYes: () => void }) {
  const [asking, setAsking] = useState(false);
  if (!asking) return <Button size="sm" variant="ghost" disabled={disabled} onClick={() => setAsking(true)}><Archive aria-hidden="true" />Archive project</Button>;
  return <span className="flex flex-wrap items-center gap-2 text-xs">
    Closes it and archives it.
    <Button size="sm" variant="accent" onClick={() => { setAsking(false); onYes(); }}>Yes</Button>
    <Button size="sm" variant="ghost" onClick={() => setAsking(false)}>Cancel</Button>
  </span>;
}
