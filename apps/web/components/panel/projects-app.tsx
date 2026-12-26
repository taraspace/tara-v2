"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Archive, ArchiveRestore, ExternalLink, Flag, Plus, RefreshCw, Star } from "lucide-react";

import { AppBar } from "@/components/panel/app-bar";
import { useAct } from "@/components/panel/use-act";
import { Button } from "@tara/ui/ui/button";
import { Input } from "@tara/ui/ui/input";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { errorText } from "@/lib/api";
import { listAsk, openable, projectsClient, type Project } from "@/lib/projects/client";
import { cn } from "@/lib/utils";
import { usePanelStore } from "@/stores/panel-store";
import { useWorkspaceStore } from "@/stores/workspace-store";

type View = "all" | "mine";
type Props = { bar: HTMLElement | null; onText: (text: string) => void };

/** Projects in Orbit: things members made, each a link. Listing one is done with Tara, who reads the page and helps it fit the rules. */
export function ProjectsApp(props: Props) {
  const viewer = useWorkspaceStore((state) => state.viewer.status);
  const pathname = usePathname();
  if (viewer === "loading") return <p className="p-4 text-sm text-muted-foreground">Loading…</p>;
  if (viewer !== "user") return <p className="p-4 text-sm text-muted-foreground">
    <Link href={`/login?next=${encodeURIComponent(pathname)}`} className="text-foreground underline underline-offset-2">Sign in</Link> to see and list projects.
  </p>;
  return <Projects {...props} />;
}

function Projects({ bar, onText }: Props) {
  const changed = usePanelStore((state) => state.changed);
  const looking = usePanelStore((state) => state.active === "projects");
  const [view, setView] = useState<View>("all");
  const [query, setQuery] = useState("");
  const [tag, setTag] = useState("");
  const [adding, setAdding] = useState(false);
  const [link, setLink] = useState("");
  const [again, setAgain] = useState(0);
  const [projects, setProjects] = useState<Project[]>();
  const [loadProblem, setLoadProblem] = useState<string | null>(null);
  const [rules, setRules] = useState<string[]>([]);
  const reload = () => setAgain((count) => count + 1);
  const { busy, problem, act } = useAct(reload);

  useEffect(() => {
    if (!looking) return;
    let stale = false;
    projectsClient.list(query, tag, view === "mine").then(
      (found) => { if (!stale) { setProjects(found); setLoadProblem(null); } },
      (failure) => { if (!stale) setLoadProblem(errorText(failure)); },
    );
    return () => { stale = true; };
  }, [query, tag, view, looking, changed, again]);

  useEffect(() => {
    if (adding && rules.length === 0) projectsClient.rules().then(setRules, () => undefined);
  }, [adding, rules.length]);

  const tags = useMemo(() => [...new Set((projects ?? []).flatMap((project) => project.tags))].slice(0, 12), [projects]);
  const address = openable(link.trim());

  const ask = (event: FormEvent) => {
    event.preventDefault();
    if (!address) return;
    onText(listAsk(address));
    setLink("");
    setAdding(false);
  };

  return <ScrollArea className="flex-1">
    <AppBar slot={bar}
      views={{ value: view, options: [["all", "All"], ["mine", "Mine"]], onChange: (next) => { setProjects(undefined); setTag(""); setView(next); } }}
      menu={[{ label: "Refresh", icon: RefreshCw, onSelect: reload }]}>
      <Button type="button" size="xs" variant="accent" onClick={() => setAdding(!adding)}><Plus aria-hidden="true" />List one</Button>
    </AppBar>
    <div className="mx-auto w-full max-w-md space-y-3 p-4">
      {adding ? <form onSubmit={ask} className="space-y-2 rounded-xl border border-border p-3">
        <p className="text-sm">Paste the link. Tara reads the page, writes the title and summary with you and lists it as soon as you say yes.</p>
        <Input aria-label="Link to your project" placeholder="https://" inputMode="url" maxLength={300} value={link} onChange={(change) => setLink(change.target.value)} />
        {link.trim() && !address ? <p className="text-xs text-destructive">It must be an https link.</p> : null}
        <Button type="submit" size="xs" variant="accent" disabled={!address}>Ask Tara to list it</Button>
        {rules.length ? <ul className="list-disc space-y-1 pl-4 text-xs text-muted-foreground">{rules.map((rule) => <li key={rule}>{rule}</li>)}</ul> : null}
      </form> : null}
      <Input aria-label="Search projects" placeholder="Search projects" maxLength={200} value={query} onChange={(change) => setQuery(change.target.value)} />
      {tags.length ? <div className="flex flex-wrap gap-1.5">{tags.map((name) => <button key={name} type="button" aria-pressed={tag === name}
        onClick={() => setTag(tag === name ? "" : name)}
        className={cn("min-h-8 rounded-pill border border-border px-2.5 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring", tag === name ? "bg-accent text-accent-foreground" : "hover:bg-muted")}>{name}</button>)}</div> : null}
      {problem || loadProblem ? <p role="alert" className="text-sm text-destructive">{problem ?? loadProblem}</p> : null}
      {!projects ? (loadProblem ? null : <p className="text-sm text-muted-foreground">Loading…</p>)
        : projects.length === 0 ? <p className="text-sm text-muted-foreground">{query || tag ? "Nothing matches." : view === "mine" ? "You have not listed a project. Press List one and paste a link." : "No projects yet. Be the first: press List one."}</p>
          : <ul className="space-y-2">{projects.map((entry) => <li key={entry.id}><Card entry={entry} busy={busy} act={act} /></li>)}</ul>}
    </div>
  </ScrollArea>;
}

function Card({ entry, busy, act }: { entry: Project; busy: boolean; act: (work: () => Promise<unknown>) => Promise<void> }) {
  const [sure, setSure] = useState(false);
  const href = openable(entry.url);
  return <article className="space-y-1.5 rounded-xl border border-border p-3">
    <div className="flex items-start justify-between gap-2">
      <h3 className="min-w-0 text-sm font-medium break-words">{entry.featured ? <Star className="mr-1 inline size-3.5 text-amber-500" aria-label="Featured" /> : null}{entry.title}</h3>
      {entry.status !== "live" ? <span className="shrink-0 rounded-pill bg-muted px-2 py-0.5 text-xs text-muted-foreground">{entry.status === "hidden" ? "Hidden by reports" : "Archived"}</span> : null}
    </div>
    <p className="text-xs break-words text-muted-foreground">{entry.summary}</p>
    <p className="text-xs text-muted-foreground">{entry.host} · by {entry.by}</p>
    {entry.tags.length ? <p className="flex flex-wrap gap-1">{entry.tags.map((name) => <span key={name} className="rounded-pill bg-muted px-2 py-0.5 text-xs">{name}</span>)}</p> : null}
    <div className="flex flex-wrap items-center gap-2 pt-1">
      {href ? <Button size="sm" variant="outline" className="min-h-10" nativeButton={false} render={<a href={href} target="_blank" rel="noopener noreferrer nofollow" />}>Open<ExternalLink aria-hidden="true" /></Button> : null}
      {entry.mine ? (entry.status === "hidden" ? null
        : <Button type="button" size="sm" variant="ghost" className="min-h-10" disabled={busy} onClick={() => void act(() => projectsClient.archive(entry.id, entry.status === "live"))}>
          {entry.status === "live" ? <><Archive aria-hidden="true" />Archive</> : <><ArchiveRestore aria-hidden="true" />Restore</>}</Button>)
        : sure ? <>
          <Button type="button" size="sm" variant="destructive" className="min-h-10" disabled={busy} onClick={() => void act(async () => { await projectsClient.report(entry.id); setSure(false); })}>Yes, report it</Button>
          <Button type="button" size="sm" variant="ghost" className="min-h-10" onClick={() => setSure(false)}>Cancel</Button>
        </> : <Button type="button" size="sm" variant="ghost" className="min-h-10" onClick={() => setSure(true)}><Flag aria-hidden="true" />Report</Button>}
    </div>
  </article>;
}
