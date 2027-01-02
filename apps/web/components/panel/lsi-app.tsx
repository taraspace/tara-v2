"use client";

import { useEffect, useMemo, useState } from "react";
import { MessageSquare, RefreshCw } from "lucide-react";

import { AppBar } from "@/components/panel/app-bar";
import { SignInFirst } from "@/components/panel/sign-in-first";
import { Button } from "@tara/ui/ui/button";
import { Input } from "@tara/ui/ui/input";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { errorText } from "@/lib/api";
import { lsiClient, PAGE, type Domain, type Finding, type FindingCard, type Question } from "@/lib/lsi/client";
import { usePanelStore } from "@/stores/panel-store";
import { useWorkspaceStore } from "@/stores/workspace-store";

type View = "findings" | "questions";
const VIEWS: [View, string][] = [["findings", "Findings"], ["questions", "Questions"]];

/** LSI in Orbit: read the public research library, browse the questions people want answered, and hand one to Tara. */
export function LsiApp({ bar, onText }: { bar: HTMLElement | null; onText: (text: string) => void }) {
  const viewer = useWorkspaceStore((state) => state.viewer.status);

  if (viewer !== "user") return <SignInFirst viewer={viewer} to="open the research library" />;
  return <Library bar={bar} onText={onText} />;
}

function Library({ bar, onText }: { bar: HTMLElement | null; onText: (text: string) => void }) {
  const looking = usePanelStore((state) => state.active === "lsi");
  const [view, setView] = useState<View>("findings");
  const [domains, setDomains] = useState<Domain[]>([]);
  const [domain, setDomain] = useState<string | null>(null);
  const [status, setStatus] = useState<"open" | "answered">("open");
  const [query, setQuery] = useState("");
  const [pages, setPages] = useState(1);
  const [found, setFound] = useState<{ key: string; findings?: FindingCard[]; questions?: Question[] }>();
  const [open, setOpen] = useState<string | null>(null);
  const [finding, setFinding] = useState<Finding>();
  const [problem, setProblem] = useState<string | null>(null);
  const [again, setAgain] = useState(0);
  const key = `${view}\n${domain ?? ""}\n${status}\n${query.trim()}\n${pages}`;
  const names = useMemo(() => new Map(domains.map((item) => [item.id, item.name])), [domains]);

  useEffect(() => {
    if (!looking) return;
    let stale = false;
    lsiClient.domains().then((answer) => { if (!stale) setDomains(answer.domains); }, (failure) => { if (!stale) setProblem(errorText(failure)); });
    return () => { stale = true; };
  }, [looking, again]);

  // Pages load together, so "More" keeps what is already shown in one list.
  useEffect(() => {
    if (!looking || open) return;
    let stale = false;
    const wanted = query.trim();
    const timer = setTimeout(async () => {
      try {
        const offsets = Array.from({ length: pages }, (_, page) => page * PAGE);
        const next = view === "findings"
          ? { findings: (await Promise.all(offsets.map((offset) => lsiClient.search(wanted, domain, offset)))).flatMap((answer) => answer.results) }
          : { questions: (await Promise.all(offsets.map((offset) => lsiClient.questions(wanted, domain, status, offset)))).flatMap((answer) => answer.questions) };
        if (!stale) { setFound({ key, ...next }); setProblem(null); }
      } catch (failure) {
        if (!stale) setProblem(errorText(failure));
      }
    }, 250);
    return () => { stale = true; clearTimeout(timer); };
  }, [looking, open, view, query, domain, status, pages, key, again]);

  useEffect(() => {
    if (!open) return;
    let stale = false;
    lsiClient.read(open).then(
      (answer) => { if (!stale) { setFinding(answer); setProblem(null); } },
      (failure) => { if (!stale) setProblem(errorText(failure)); },
    );
    return () => { stale = true; };
  }, [open, again]);

  const reset = (change: () => void) => { change(); setPages(1); };
  const shown = open && finding?.id === open ? finding : undefined;
  const current = found?.key === key ? found : undefined;
  const items = (view === "findings" ? current?.findings : current?.questions) ?? [];
  const more = items.length === pages * PAGE;
  const crumbs = open
    ? [{ label: "Research", onSelect: () => setOpen(null) }, { label: shown?.id ?? "…" }]
    : [{ label: "Research" }];
  const menu = [
    { label: "Refresh", icon: RefreshCw, onSelect: () => setAgain((count) => count + 1) },
    ...(shown ? [{ label: "Ask Tara about it", icon: MessageSquare, onSelect: () => onText(`Read LSI finding ${shown.id} ("${shown.title}") and tell me what it found and how sure it is.`) }] : []),
    ...(!open ? [{ label: "Check an idea with Tara", icon: MessageSquare, onSelect: () => onText("Check this idea against LSI's published research before I pursue it: ") }] : []),
  ];

  return <ScrollArea className="flex-1">
    <AppBar slot={bar} crumbs={crumbs} menu={menu} views={open ? undefined : { value: view, options: VIEWS, onChange: (next) => reset(() => setView(next)) }} />
    <div className="@container mx-auto w-full max-w-3xl space-y-3 p-4">
      {problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : null}
      {open ? (shown ? <FindingPage finding={shown} field={names.get(shown.domain) ?? shown.domain} onOpen={setOpen} /> : <p className="text-sm text-muted-foreground">Loading…</p>) : <>
        <div className="flex flex-col gap-2 @md:flex-row">
          <Input aria-label={view === "findings" ? "Search findings" : "Search questions"} placeholder={view === "findings" ? "Search findings" : "Search questions"} maxLength={300}
            value={query} onChange={(change) => reset(() => setQuery(change.target.value))} className="@md:flex-1" />
          <select aria-label="Field" value={domain ?? ""} onChange={(change) => reset(() => setDomain(change.target.value || null))}
            className="h-10 rounded-lg border border-input bg-background px-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring @md:w-56">
            <option value="">Every field</option>
            {domains.map((item) => <option key={item.id} value={item.id}>{item.name} ({view === "findings" ? item.findings : item.openQuestions})</option>)}
          </select>
        </div>
        {view === "questions" ? <div role="group" aria-label="Status" className="flex gap-1">
          {(["open", "answered"] as const).map((value) => <Button key={value} type="button" size="sm" variant={status === value ? "secondary" : "ghost"} aria-pressed={status === value} onClick={() => reset(() => setStatus(value))}>
            {value === "open" ? "Waiting for an answer" : "Answered"}
          </Button>)}
        </div> : null}
        {!current && !problem ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
        {current && !items.length ? <p className="text-sm text-muted-foreground">Nothing matches.</p> : null}
        {view === "findings" && current?.findings?.length ? <ul className="space-y-2">
          {current.findings.map((item) => <li key={item.id}>
            <button type="button" onClick={() => setOpen(item.id)} className="block w-full rounded-xl border border-border bg-card p-3 text-left outline-none hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring">
              <span className="block text-sm font-medium">{item.title}</span>
              <span className="mt-1 line-clamp-2 block text-xs text-muted-foreground">{item.question}</span>
              <span className="mt-1 block text-xs text-muted-foreground">{item.id} · {names.get(item.domain) ?? item.domain} · {item.createdAt.slice(0, 10)}</span>
            </button>
          </li>)}
        </ul> : null}
        {view === "questions" && current?.questions?.length ? <ul className="space-y-2">
          {current.questions.map((item) => <li key={item.id} className="rounded-xl border border-border bg-card p-3">
            <p className="text-sm">{item.text}</p>
            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <span>{item.id} · {names.get(item.domain) ?? item.domain}{item.answeredBy ? ` · ${item.answeredBy === 1 ? "1 finding" : `${item.answeredBy} findings`}` : ""}</span>
              {item.status === "open" ? <Button type="button" size="sm" variant="ghost" className="ml-auto" onClick={() => onText(`Research LSI question ${item.id}: "${item.text}". Check what LSI already has first, then tell me what you found before publishing anything.`)}>
                Research with Tara
              </Button> : null}
            </div>
          </li>)}
        </ul> : null}
        {more ? <Button type="button" variant="outline" className="w-full" onClick={() => setPages((count) => count + 1)}>More</Button> : null}
        <p className="text-xs text-muted-foreground">LSI is a public library: &ldquo;published&rdquo; means a finding passed its checks, not that it is true.</p>
      </>}
    </div>
  </ScrollArea>;
}

function Part({ title, children }: { title: string; children: React.ReactNode }) {
  return <section className="space-y-1">
    <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{title}</h3>
    <div className="whitespace-pre-wrap text-sm leading-6">{children}</div>
  </section>;
}

function FindingPage({ finding, field, onOpen }: { finding: Finding; field: string; onOpen: (id: string) => void }) {
  const links = [...finding.relations.map((link) => ({ ...link, way: link.type })), ...finding.citedBy.map((link) => ({ ...link, way: `cited by (${link.type})` }))];
  return <article className="space-y-4">
    <header className="space-y-1">
      <h2 className="text-lg font-semibold leading-snug">{finding.title}</h2>
      <p className="text-xs text-muted-foreground">
        {finding.id} · {field}{finding.topic ? ` · ${finding.topic}` : ""} · {finding.createdAt.slice(0, 10)}
        {finding.answers ? ` · answers ${finding.answers}` : ""}
      </p>
    </header>
    <Part title="Question">{finding.question}</Part>
    {finding.hypothesis ? <Part title="Hypothesis">{finding.hypothesis}</Part> : null}
    <Part title="Method">{finding.method}</Part>
    <Part title="Findings">
      <ol className="list-decimal space-y-1 pl-5">{finding.findings.map((line, index) => <li key={index}>{line}</li>)}</ol>
    </Part>
    <Part title="Limitations">{finding.limitations}</Part>
    <Part title="Conclusion">{finding.conclusion}</Part>
    {finding.openQuestions?.length ? <Part title="Open questions">
      <ul className="list-disc space-y-1 pl-5">{finding.openQuestions.map((line, index) => <li key={index}>{line}</li>)}</ul>
    </Part> : null}
    {links.length ? <Part title="Linked findings">
      <ul className="space-y-1">{links.map((link) => <li key={`${link.way}${link.id}`}>
        <button type="button" onClick={() => onOpen(link.id)} className="rounded-md text-left underline underline-offset-2 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">{link.title}</button>
        <span className="text-xs text-muted-foreground"> · {link.way}</span>
      </li>)}</ul>
    </Part> : null}
    {finding.references?.length ? <Part title="References">
      <ul className="list-disc space-y-1 break-words pl-5 text-xs text-muted-foreground">{finding.references.map((line, index) => <li key={index}>{line}</li>)}</ul>
    </Part> : null}
    {finding.provenance?.tool ? <p className="text-xs text-muted-foreground">Made with {finding.provenance.tool}{finding.provenance.version ? ` ${finding.provenance.version}` : ""}{finding.provenance.models?.length ? `, ${finding.provenance.models.join(", ")}` : ""}.</p> : null}
  </article>;
}
