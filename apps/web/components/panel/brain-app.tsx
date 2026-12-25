"use client";

import { useEffect, useMemo, useState } from "react";
import { MessageSquarePlus, RefreshCw } from "lucide-react";

import { ForceMap, type MapEdge, type MapNode } from "@/components/brain/force-map";
import { AppBar } from "@/components/panel/app-bar";
import { Button } from "@tara/ui/ui/button";
import { Input } from "@tara/ui/ui/input";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { errorText } from "@/lib/api";
import { brainClient, type BrainDetail, type BrainGraph, type BrainKind } from "@/lib/brain/client";
import { cn } from "@/lib/utils";

/** What a tool does, so reading, changing and acting can be told apart on the map. */
const KINDS: Record<BrainKind, { label: string; color: string }> = {
  read: { label: "reads", color: "hsl(210 60% 62%)" },
  write: { label: "writes", color: "hsl(35 85% 60%)" },
  delete: { label: "deletes", color: "hsl(0 70% 62%)" },
  action: { label: "acts", color: "hsl(280 55% 68%)" },
  agent: { label: "helpers", color: "hsl(150 50% 55%)" },
  ask: { label: "asks you", color: "hsl(55 70% 55%)" },
};
/** Chats on one topic share a colour; a chat not yet embedded stays plain. */
const topicColor = (topic: number) => (topic < 0 ? undefined : `hsl(${(topic * 67 + 20) % 360} 62% 64%)`);
const fellowTag = (session: { kind: string; archived: boolean }) =>
  session.kind === "fellow_task" ? (session.archived ? "Retired Fellow task" : "Fellow task")
    : session.kind === "fellow" ? (session.archived ? "Retired Fellow" : "Fellow") : null;

const ago = (iso: string) => {
  const minutes = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 1440) return `${Math.round(minutes / 60)} h ago`;
  return `${Math.round(minutes / 1440)} d ago`;
};

/** Brain in Orbit: your chats and the tools each used, as a map (the Constellation), and one chat as a timeline. */
export function BrainApp({ bar, onText }: { bar: HTMLElement | null; onText: (text: string) => void }) {
  const [graph, setGraph] = useState<BrainGraph>();
  const [problem, setProblem] = useState<string | null>(null);
  const [again, setAgain] = useState(0);
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => {
    let stale = false;
    brainClient.graph().then((found) => { if (!stale) { setGraph(found); setProblem(null); } }, (failure) => { if (!stale) setProblem(errorText(failure)); });
    return () => { stale = true; };
  }, [again]);
  const title = graph?.sessions.find((session) => session.id === open)?.title;
  const Shell = open ? ScrollArea : "div";
  return <Shell className={open ? "flex-1" : "relative flex min-h-0 flex-1 flex-col"}>
    <AppBar
      slot={bar}
      crumbs={open ? [{ label: "Brain", onSelect: () => setOpen(null) }, { label: title ?? "Chat" }] : [{ label: "Brain" }]}
      menu={[{ label: "Refresh", icon: RefreshCw, onSelect: () => setAgain((count) => count + 1) }]}
    />
    <div className={open ? "w-full space-y-3 p-3 sm:p-4" : "relative flex min-h-0 flex-1 flex-col"}>
      {problem ? <p role="alert" className="p-4 text-sm text-destructive">{problem}</p> : null}
      {!graph && !problem ? <p className="p-4 text-sm text-muted-foreground">Loading…</p> : null}
      {graph && !open ? <Constellation graph={graph} onOpen={setOpen} /> : null}
      {open ? <div className="mx-auto w-full max-w-3xl space-y-3"><Timeline id={open} onText={onText} /></div> : null}
    </div>
  </Shell>;
}

function Constellation({ graph, onOpen }: { graph: BrainGraph; onOpen: (id: string) => void }) {
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<string | null>(null);

  const world = useMemo(() => {
    const nodes = new Map<string, MapNode>();
    const edges: MapEdge[] = [];
    for (const session of graph.sessions) {
      const tag = fellowTag(session);
      nodes.set(session.id, { id: session.id, kind: "session", label: tag ? `${tag} · ${session.title}` : session.title, r: 6 + Math.min(10, Math.sqrt(session.calls)), calls: session.calls, color: tag ? (session.archived ? "hsl(210 18% 52%)" : "hsl(210 62% 50%)") : topicColor(session.topic) });
    }
    for (const link of graph.links) if (!nodes.has(`tool:${link.tool}`)) nodes.set(`tool:${link.tool}`, { id: `tool:${link.tool}`, kind: "tool", label: link.tool, r: 4, calls: 0, color: KINDS[link.kind]?.color });
    for (const helper of graph.helpers ?? []) {
      if (!nodes.has(helper.chatId)) continue;
      const id = `helper:${helper.id}`;
      nodes.set(id, { id, kind: "helper", label: `helper (${helper.status})`, r: 3.5, calls: 0, color: KINDS.agent.color });
      edges.push({ source: helper.chatId, target: id, n: 1 });
      for (const used of helper.tools) {
        const tool = nodes.get(`tool:${used.tool}`);
        if (tool) edges.push({ source: id, target: tool.id, n: used.count });
      }
    }
    for (const near of graph.similar) if (nodes.has(near.a) && nodes.has(near.b)) edges.push({ source: near.a, target: near.b, n: 0, sim: near.score });
    for (const link of graph.links) {
      const tool = nodes.get(`tool:${link.tool}`);
      if (nodes.has(link.chatId) && tool) { edges.push({ source: link.chatId, target: tool.id, n: link.count }); tool.calls += link.count; }
    }
    return { nodes: [...nodes.values()], edges };
  }, [graph]);


  const session = graph.sessions.find((item) => item.id === picked);
  const tool = picked?.startsWith("tool:") ? picked.slice(5) : null;
  const used = tool ? graph.links.filter((link) => link.tool === tool) : [];

  if (graph.sessions.length === 0) return <p className="m-4 rounded-lg border border-border p-6 text-center text-sm text-muted-foreground">Nothing here yet. Chat with Tara and your sessions appear as a map, joined by the tools they used.</p>;
  return <div className="relative min-h-0 flex-1 overflow-hidden bg-card">
    <ForceMap world={world} query={query} picked={picked} onPick={setPicked} label="Map of your chats and the tools they used" />
    <div className="pointer-events-none absolute inset-x-3 top-3 flex flex-wrap items-center gap-2">
      <Input aria-label="Search your sessions and tools" className="pointer-events-auto max-w-xs bg-background/90 backdrop-blur" placeholder="Search sessions and tools" value={query} maxLength={60} onChange={(change) => setQuery(change.target.value)} />
    </div>
    <div className="pointer-events-none absolute bottom-2 left-3 flex max-w-[calc(100%-1.5rem)] flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
      <span>● chat (colour = topic)</span><span>┄ similar</span><span style={{ color: KINDS.agent.color }}>◆</span><span>helper</span>
      {(Object.keys(KINDS) as BrainKind[]).map((kind) => <span key={kind}><span style={{ color: KINDS[kind].color }}>■</span> {KINDS[kind].label}</span>)}
    </div>
    {session ? <div className="absolute bottom-3 right-3 flex max-w-[min(22rem,calc(100%-1.5rem))] items-center justify-between gap-3 rounded-lg border border-border bg-background/95 p-3 backdrop-blur">
      <div className="min-w-0"><p className="truncate text-sm font-medium">{session.title}{fellowTag(session) ? <span className="ml-2 rounded-full bg-muted px-2 py-0.5 text-[10px] font-semibold text-muted-foreground">{session.kind === "fellow_task" ? (session.archived ? "Retired Fellow task" : "Fellow task") : (session.archived ? "Retired Fellow" : "Fellow channel")}</span> : null}</p><p className="text-xs text-muted-foreground">{session.turns} replies · {session.calls} tool calls · {ago(session.updatedAt)}</p>{session.summary ? <p className="mt-1 line-clamp-3 text-xs">{session.summary}</p> : null}</div>
      <Button size="sm" variant="secondary" onClick={() => onOpen(session.id)}>Open timeline</Button>
    </div> : null}
    {tool ? <div className="absolute bottom-3 right-3 rounded-lg border border-border bg-background/95 p-3 text-sm backdrop-blur"><p className="font-medium">{tool}{used[0] ? <span className="ml-2 text-xs font-normal text-muted-foreground">{KINDS[used[0].kind]?.label}</span> : null}</p><p className="text-xs text-muted-foreground">Used in {used.length} {used.length === 1 ? "session" : "sessions"}, {used.reduce((sum, link) => sum + link.count, 0)} times.</p></div> : null}
  </div>;
}

function Timeline({ id, onText }: { id: string; onText: (text: string) => void }) {
  const [detail, setDetail] = useState<BrainDetail>();
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    let stale = false;
    brainClient.session(id).then((found) => { if (!stale) setDetail(found); }, (failure) => { if (!stale) setProblem(errorText(failure)); });
    return () => { stale = true; };
  }, [id]);
  if (problem) return <p role="alert" className="text-sm text-destructive">{problem}</p>;
  if (!detail) return <p className="text-sm text-muted-foreground">Loading…</p>;
  const counts = new Map<string, number>();
  for (const call of detail.calls) counts.set(call.name, (counts.get(call.name) ?? 0) + 1);
  const helperTurns = detail.turns.filter((turn) => turn.subagent);
  const helperIds = new Set(helperTurns.map((turn) => turn.id));
  const top = [...counts].sort((a, b) => b[1] - a[1]);
  return <>
    <div className="flex items-start justify-between gap-3">
      <p className="text-sm text-muted-foreground">{fellowTag(detail.session) ? `${detail.session.kind === "fellow_task" ? (detail.session.archived ? "Retired Fellow task" : "Fellow task") : (detail.session.archived ? "Retired Fellow" : "Fellow channel")} · ` : ""}{detail.session.turns} replies · {detail.session.calls} tool calls · {ago(detail.session.updatedAt)}</p>
      <Button size="sm" variant="secondary" onClick={() => onText(`Summarise what we did in my chat “${detail.session.title}” and what is still open.`)}><MessageSquarePlus aria-hidden="true" />Ask Tara</Button>
    </div>
    {top.length ? <div className="flex flex-wrap gap-1.5">{top.map(([name, n]) => <span key={name} className="rounded-full border border-border px-2 py-0.5 text-xs">{name} <span className="text-muted-foreground">×{n}</span></span>)}</div> : null}
    {helperTurns.length ? <div className="space-y-1 rounded-lg border border-border p-2 text-xs">
      <p className="font-medium">Helpers ({helperTurns.length})</p>
      {helperTurns.map((turn) => { const own = detail.calls.filter((call) => call.turnId === turn.id); return <p key={turn.id} className="text-muted-foreground"><span className="text-foreground">{turn.status}</span> · {ago(turn.at)} · {own.length} {own.length === 1 ? "call" : "calls"}{own.length ? `: ${[...new Set(own.map((call) => call.name))].slice(0, 4).join(", ")}` : ""}</p>; })}
    </div> : null}
    <ol className="space-y-1.5 border-l border-border pl-4">
      {detail.calls.length === 0 ? <li className="text-sm text-muted-foreground">No tool calls in this chat.</li> : null}
      {detail.calls.map((call, index) => <li key={`${call.turnId}-${index}`} className="relative text-sm">
        <span className={cn("absolute -left-[1.3rem] top-1.5 size-2 rounded-full", call.ok === false ? "bg-destructive" : call.ok ? "bg-accent" : "bg-muted-foreground")} aria-hidden="true" />
        <span className="font-medium">{call.name}</span>{helperIds.has(call.turnId) ? <span className="ml-2 rounded bg-muted px-1 text-xs">helper</span> : null}
        <span className="ml-2 text-xs" style={{ color: KINDS[call.kind]?.color }}>{KINDS[call.kind]?.label}</span>
        <span className="ml-2 text-xs text-muted-foreground">{new Date(call.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}{call.millis != null ? ` · ${call.millis < 1000 ? `${call.millis} ms` : `${(call.millis / 1000).toFixed(1)} s`}` : ""}{call.ok === false ? " · failed" : ""}</span>
      </li>)}
    </ol>
  </>;
}
