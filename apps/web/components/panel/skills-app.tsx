"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { Download, ExternalLink, MessageSquare, RefreshCw, Trash2 } from "lucide-react";

import { MessageResponse } from "@tara/ui/chat/message";
import { AppBar } from "@/components/panel/app-bar";
import { useAct } from "@/components/panel/use-act";
import { Button } from "@tara/ui/ui/button";
import { Input } from "@tara/ui/ui/input";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { errorText } from "@/lib/api";
import { skillsClient, sourceFrom, type Found, type Installed, type Opened } from "@/lib/skills/client";
import { usePanelStore } from "@/stores/panel-store";
import { useWorkspaceStore } from "@/stores/workspace-store";

type Props = { bar: HTMLElement | null; onText: (text: string) => void };

/** Skills in Orbit: what is installed, and a way to find more on skills.sh. A skill is guidance Tara reads, never a permission. */
export function SkillsApp(props: Props) {
  const viewer = useWorkspaceStore((state) => state.viewer.status);
  const pathname = usePathname();
  if (viewer === "loading") return <p className="p-4 text-sm text-muted-foreground">Loading…</p>;
  if (viewer !== "user") return <p className="p-4 text-sm text-muted-foreground">
    <Link href={`/login?next=${encodeURIComponent(pathname)}`} className="text-foreground underline underline-offset-2">Sign in</Link> to add skills for Tara.
  </p>;
  return <Skills {...props} />;
}

function Skills({ bar, onText }: Props) {
  const looking = usePanelStore((state) => state.active === "skills");
  const changed = usePanelStore((state) => state.changed);
  const [query, setQuery] = useState("");
  const [again, setAgain] = useState(0);
  const [installed, setInstalled] = useState<Installed[]>();
  const [found, setFound] = useState<{ key: string; skills: Found[] }>();
  const [open, setOpen] = useState<Opened | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const reload = () => setAgain((count) => count + 1);
  const { busy, problem: actProblem, act } = useAct(reload);
  const wanted = query.trim();
  const link = sourceFrom(wanted);

  useEffect(() => {
    if (!looking) return;
    let stale = false;
    skillsClient.installed().then(
      (list) => { if (!stale) { setInstalled(list); setProblem(null); } },
      (failure) => { if (!stale) setProblem(errorText(failure)); },
    );
    return () => { stale = true; };
  }, [looking, again, changed]);

  useEffect(() => {
    if (!looking || wanted.length < 2 || link) return;
    let stale = false;
    const timer = setTimeout(() => {
      skillsClient.search(wanted).then(
        (skills) => { if (!stale) { setFound({ key: wanted, skills }); setProblem(null); } },
        (failure) => { if (!stale) setProblem(errorText(failure)); },
      );
    }, 400);
    return () => { stale = true; clearTimeout(timer); };
  }, [looking, wanted, link]);

  const have = new Set((installed ?? []).map((skill) => skill.source));
  const results = found?.key === wanted ? found.skills : undefined;
  const install = (source: string) => act(async () => {
    const done = await skillsClient.install(source);
    setSaid(done.new ? "Installed." : done.changed ? "Updated." : "Already up to date.");
  });
  const menu = [
    { label: "Refresh", icon: RefreshCw, onSelect: reload },
    { label: "Ask Tara to find a skill", icon: MessageSquare, onSelect: () => onText(wanted ? `Find me a skill for ${wanted} on skills.sh.` : "Find me a useful skill on skills.sh.") },
  ];
  const crumbs = open
    ? [{ label: "Skills", onSelect: () => setOpen(null) }, { label: open.name }]
    : [{ label: "Skills" }];

  return <ScrollArea className="flex-1">
    <AppBar slot={bar} crumbs={crumbs} menu={menu} />
    <div className="@container mx-auto w-full max-w-3xl space-y-3 p-4">
      {problem || actProblem ? <p role="alert" className="text-sm text-destructive">{problem ?? actProblem}</p> : null}
      {said ? <p role="status" className="text-sm text-muted-foreground">{said}</p> : null}
      {open ? <div className="space-y-3">
        <p className="text-sm text-muted-foreground">{open.description}</p>
        <p className="text-xs text-muted-foreground">From github.com/{open.source.split("/").slice(0, 2).join("/")}. Tara reads it as guidance; it cannot give her new permissions.</p>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" disabled={busy} onClick={() => act(async () => { const done = await skillsClient.update(open.id); setSaid(done.changed ? "Updated." : "Already up to date."); })}><RefreshCw aria-hidden="true" /> Update</Button>
          <Button variant="outline" disabled={busy} onClick={() => act(async () => { await skillsClient.remove(open.id); setOpen(null); setSaid("Removed."); })}><Trash2 aria-hidden="true" /> Remove</Button>
        </div>
        <div className="rounded-xl border border-border bg-card p-3 text-sm"><MessageResponse>{open.markdown}</MessageResponse></div>
      </div> : <>
        <Input aria-label="Find a skill" placeholder="Find a skill, or paste owner/repo/skill or a GitHub link" maxLength={300} value={query} onChange={(change) => { setQuery(change.target.value); setSaid(null); }} />
        {link ? <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-card p-3">
          <p className="min-w-0 flex-1 text-sm break-words">{link}</p>
          <Button variant="accent" disabled={busy} onClick={() => install(link)}><Download aria-hidden="true" /> {have.has(link) ? "Reinstall" : "Install"}</Button>
        </div> : null}
        {wanted.length >= 2 && !link ? <section aria-label="Results" className="space-y-2">
          {!results ? <p className="text-sm text-muted-foreground">Searching…</p> : null}
          {results && !results.length ? <p className="text-sm text-muted-foreground">Nothing matches. Try one short word.</p> : null}
          <ul className="space-y-2">{(results ?? []).map((skill) => <li key={skill.source} className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-card p-3">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium break-words">{skill.name}</p>
              <p className="text-xs break-words text-muted-foreground">{skill.source} · {skill.installs.toLocaleString()} installs</p>
            </div>
            <Button variant={have.has(skill.source) ? "outline" : "accent"} disabled={busy || have.has(skill.source)} onClick={() => install(skill.source)}>{have.has(skill.source) ? "Installed" : "Install"}</Button>
          </li>)}</ul>
        </section> : <section aria-label="Installed" className="space-y-2">
          <h2 className="text-sm font-medium">Installed</h2>
          {!installed ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
          {installed && !installed.length ? <p className="text-sm text-muted-foreground">Nothing yet. Search above, or ask Tara to find a skill for what you do.</p> : null}
          <ul className="space-y-2">{(installed ?? []).map((skill) => <li key={skill.id}>
            <button type="button" onClick={() => skillsClient.read(skill.id).then(setOpen, (failure) => setProblem(errorText(failure)))} className="flex min-h-10 w-full flex-col items-start gap-0.5 rounded-xl border border-border bg-card p-3 text-left outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring">
              <span className="text-sm font-medium">{skill.name}</span>
              <span className="line-clamp-2 text-xs text-muted-foreground">{skill.description || skill.source}</span>
            </button>
          </li>)}</ul>
        </section>}
        <p className="flex items-center gap-1 text-xs text-muted-foreground">Search is skills.sh; files come from GitHub. <a href="https://skills.sh" target="_blank" rel="noopener noreferrer" className="inline-flex min-h-10 items-center gap-1 underline underline-offset-2">skills.sh <ExternalLink className="size-3.5" aria-hidden="true" /></a></p>
      </>}
    </div>
  </ScrollArea>;
}
