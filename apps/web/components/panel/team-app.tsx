"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { MessageSquare, Pencil, Pause, Play, Plus, RefreshCw, Save, Trash2, Zap } from "lucide-react";

import { describeTeamTrigger, type TeamAgent, type TeamRun } from "@tara/sdk";
import { AppBar } from "@/components/panel/app-bar";
import { useAct } from "@/components/panel/use-act";
import { Button } from "@tara/ui/ui/button";
import { Input } from "@tara/ui/ui/input";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { Textarea } from "@tara/ui/ui/textarea";
import { errorText } from "@/lib/api";
import { agentFrom, blankForm, formFrom, teamClient, TOPICS, when, type AgentForm, type TriggerKind } from "@/lib/team/client";
import { usePanelStore } from "@/stores/panel-store";
import { useWorkspaceStore } from "@/stores/workspace-store";

type Props = { bar: HTMLElement | null; onText: (text: string) => void };

/** TaraTeam in Orbit: agents that run by themselves, and what each run did. Every press here is the person's yes. */
export function TeamApp(props: Props) {
  const viewer = useWorkspaceStore((state) => state.viewer.status);
  const pathname = usePathname();
  if (viewer === "loading") return <p className="p-4 text-sm text-muted-foreground">Loading…</p>;
  if (viewer !== "user") return <p className="p-4 text-sm text-muted-foreground">
    <Link href={`/login?next=${encodeURIComponent(pathname)}`} className="text-foreground underline underline-offset-2">Sign in</Link> to make agents that work for you.
  </p>;
  return <Team {...props} />;
}

const KINDS: { kind: TriggerKind; label: string }[] = [
  { kind: "cron", label: "On a schedule" },
  { kind: "every", label: "Every few hours" },
  { kind: "once", label: "Once" },
  { kind: "event", label: "When something happens" },
];

const field = "flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring";

function Team({ bar, onText }: Props) {
  const looking = usePanelStore((state) => state.active === "team");
  const changed = usePanelStore((state) => state.changed);
  const model = useWorkspaceStore((state) => state.model);
  const [again, setAgain] = useState(0);
  const [agents, setAgents] = useState<TeamAgent[]>();
  const [openId, setOpenId] = useState<string | null>(null);
  /** The form open, and the agent it changes (none: a new one). */
  const [making, setMaking] = useState<AgentForm | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [runs, setRuns] = useState<{ agentId: string; chatId: string; runs: TeamRun[] }>();
  const [problem, setProblem] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const reload = () => setAgain((count) => count + 1);
  const { busy, problem: actProblem, act } = useAct(reload);
  const open = agents?.find((agent) => agent.agentId === openId) ?? null;

  useEffect(() => {
    if (!looking) return;
    let stale = false;
    teamClient.list().then(
      (list) => { if (!stale) { setAgents(list); setProblem(null); } },
      (failure) => { if (!stale) setProblem(errorText(failure)); },
    );
    return () => { stale = true; };
  }, [looking, again, changed]);

  useEffect(() => {
    if (!looking || !openId) return;
    let stale = false;
    teamClient.runs(openId, 20).then(
      (found) => { if (!stale) setRuns({ agentId: openId, ...found }); },
      (failure) => { if (!stale) setProblem(errorText(failure)); },
    );
    return () => { stale = true; };
  }, [looking, openId, again, changed]);

  const save = (form: AgentForm) => {
    const made = agentFrom(form);
    if ("problem" in made) return setProblem(made.problem);
    return act(async () => {
      // A trigger sent on a change replaces the old one whole, so the form always sends all of it.
      const agent = editing ? await teamClient.update(editing, made.agent, { yes: true }) : await teamClient.create(made.agent, { yes: true });
      setMaking(null);
      setEditing(null);
      setOpenId(agent.agentId);
      setSaid(editing ? "Saved." : "Made. It runs on your credit when its time comes.");
    });
  };
  const close = () => { setMaking(null); setEditing(null); setProblem(null); };
  const menu = [
    { label: "Refresh", icon: RefreshCw, onSelect: reload },
    { label: "Ask Tara to plan an agent", icon: MessageSquare, onSelect: () => onText("Help me plan a TaraTeam agent for something I do again and again.") },
  ];
  const crumbs = making
    ? [{ label: "TaraTeam", onSelect: () => { close(); setOpenId(null); } }, { label: editing ? `Edit ${open?.name ?? "agent"}` : "New agent" }]
    : open
      ? [{ label: "TaraTeam", onSelect: () => setOpenId(null) }, { label: open.name }]
      : [{ label: "TaraTeam" }];

  return <ScrollArea className="flex-1">
    <AppBar slot={bar} crumbs={crumbs} menu={menu} />
    <div className="@container mx-auto w-full max-w-3xl space-y-3 p-4">
      {problem || actProblem ? <p role="alert" className="text-sm text-destructive">{problem ?? actProblem}</p> : null}
      {said ? <p role="status" className="text-sm text-muted-foreground">{said}</p> : null}
      {making ? <AgentEditor form={making} editing={Boolean(editing)} busy={busy} onChange={(form) => { setMaking(form); setProblem(null); }} onSave={() => save(making)} onCancel={close} />
        : open ? <Agent agent={open} runs={runs?.agentId === open.agentId ? runs : undefined} busy={busy}
          onToggle={() => act(async () => { await teamClient.update(open.agentId, { enabled: !open.enabled }, { yes: true }); setSaid(open.enabled ? "Turned off." : "Turned on."); })}
          onRun={() => act(async () => { await teamClient.runNow(open.agentId, { yes: true }); setSaid("Queued. The run shows in its chat."); })}
          onEdit={() => { setEditing(open.agentId); setMaking(formFrom(open)); setSaid(null); }}
          onRemove={() => act(async () => { await teamClient.remove(open.agentId, { yes: true }); setOpenId(null); setSaid("Removed. Its chat and past runs stay."); })} />
        : <section aria-label="Agents" className="space-y-2">
          <div className="flex items-center gap-2">
            <h2 className="flex-1 text-sm font-medium">Your agents</h2>
            <Button variant="accent" onClick={() => { setEditing(null); setMaking(blankForm(model ?? "")); setSaid(null); }}><Plus aria-hidden="true" /> New agent</Button>
          </div>
          {!agents ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
          {agents && !agents.length ? <p className="text-sm text-muted-foreground">No agents yet. An agent runs by itself, on a schedule or when something happens, and writes in its own chat.</p> : null}
          <ul className="space-y-2">{(agents ?? []).map((agent) => <li key={agent.agentId}>
            <button type="button" onClick={() => { setOpenId(agent.agentId); setSaid(null); }} className="flex min-h-10 w-full flex-col items-start gap-0.5 rounded-xl border border-border bg-card p-3 text-left outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring">
              <span className="text-sm font-medium">{agent.name}</span>
              <span className="text-xs text-muted-foreground">{describeTeamTrigger(agent.trigger)} · {agent.enabled ? (agent.nextRunAt ? `next ${when(agent.nextRunAt)}` : "on") : (agent.pausedReason ?? "off")}</span>
            </button>
          </li>)}</ul>
        </section>}
    </div>
  </ScrollArea>;
}

function AgentEditor({ form, editing, busy, onChange, onSave, onCancel }: {
  form: AgentForm;
  editing: boolean;
  busy: boolean;
  onChange: (form: AgentForm) => void;
  onSave: () => void;
  onCancel: () => void;
}) {
  const set = (change: Partial<AgentForm>) => onChange({ ...form, ...change });
  return <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); onSave(); }}>
    <label className="block space-y-1 text-sm">
      <span className="font-medium">Name</span>
      <Input maxLength={80} value={form.name} onChange={(event) => set({ name: event.target.value })} placeholder="Morning brief" />
    </label>
    <label className="block space-y-1 text-sm">
      <span className="font-medium">What it does on each run</span>
      <Textarea maxLength={8000} rows={5} value={form.brief} onChange={(event) => set({ brief: event.target.value })} placeholder="Read my calendar and notes, and tell me what matters today." />
    </label>
    <label className="block space-y-1 text-sm">
      <span className="font-medium">Model</span>
      <Input maxLength={100} value={form.model} onChange={(event) => set({ model: event.target.value })} />
    </label>
    <label className="block space-y-1 text-sm">
      <span className="font-medium">When it runs</span>
      <select className={field} value={form.kind} onChange={(event) => set({ kind: event.target.value as TriggerKind })}>
        {KINDS.map((kind) => <option key={kind.kind} value={kind.kind}>{kind.label}</option>)}
      </select>
    </label>
    {form.kind === "cron" ? <div className="grid gap-3 @md:grid-cols-2">
      <label className="block space-y-1 text-sm">
        <span className="font-medium">Schedule (cron)</span>
        <Input maxLength={100} value={form.cron} onChange={(event) => set({ cron: event.target.value })} />
        <span className="block text-xs text-muted-foreground">0 8 * * * is 8:00 every day; 0 9 * * 1-5 is 9:00 on weekdays.</span>
      </label>
      <label className="block space-y-1 text-sm">
        <span className="font-medium">Time zone</span>
        <Input maxLength={64} value={form.zone} onChange={(event) => set({ zone: event.target.value })} />
      </label>
    </div> : null}
    {form.kind === "every" ? <label className="block space-y-1 text-sm">
      <span className="font-medium">Hours between runs</span>
      <Input type="number" min={0.25} max={720} step={0.25} value={form.hours} onChange={(event) => set({ hours: event.target.value })} />
    </label> : null}
    {form.kind === "once" ? <label className="block space-y-1 text-sm">
      <span className="font-medium">When</span>
      <Input type="datetime-local" value={form.at} onChange={(event) => set({ at: event.target.value })} />
    </label> : null}
    {form.kind === "event" ? <label className="block space-y-1 text-sm">
      <span className="font-medium">When this happens</span>
      <select className={field} value={form.topic} onChange={(event) => set({ topic: event.target.value })}>
        {TOPICS.map((topic) => <option key={topic.topic} value={topic.topic}>{topic.label}</option>)}
      </select>
    </label> : null}
    <p className="text-xs text-muted-foreground">Each run is a reply in the agent&apos;s own chat and spends your credit. It never does anything that needs your yes.</p>
    <div className="flex flex-wrap gap-2">
      <Button type="submit" variant="accent" disabled={busy}>{editing ? <><Save aria-hidden="true" /> Save</> : <><Plus aria-hidden="true" /> Make agent</>}</Button>
      <Button type="button" variant="outline" disabled={busy} onClick={onCancel}>Cancel</Button>
    </div>
  </form>;
}

const RUN_WORDS: Record<TeamRun["status"], string> = {
  queued: "Waiting",
  leased: "Starting",
  started: "Running",
  done: "Done",
  failed: "Failed",
  skipped: "Skipped",
};

function Agent({ agent, runs, busy, onToggle, onRun, onEdit, onRemove }: {
  agent: TeamAgent;
  runs: { chatId: string; runs: TeamRun[] } | undefined;
  busy: boolean;
  onToggle: () => void;
  onRun: () => void;
  onEdit: () => void;
  onRemove: () => void;
}) {
  return <div className="space-y-3">
    <p className="text-sm text-muted-foreground">
      {describeTeamTrigger(agent.trigger)} · {agent.model} · {agent.enabled ? (agent.nextRunAt ? `next run ${when(agent.nextRunAt)}` : "on") : (agent.pausedReason ?? "off")}
    </p>
    <div className="flex flex-wrap gap-2">
      <Button variant="outline" disabled={busy} onClick={onRun}><Zap aria-hidden="true" /> Run now</Button>
      <Button variant="outline" disabled={busy} onClick={onToggle}>{agent.enabled ? <><Pause aria-hidden="true" /> Turn off</> : <><Play aria-hidden="true" /> Turn on</>}</Button>
      <Button variant="outline" disabled={busy} onClick={onEdit}><Pencil aria-hidden="true" /> Edit</Button>
      <Button variant="outline" disabled={busy} onClick={onRemove}><Trash2 aria-hidden="true" /> Remove</Button>
      <Button variant="outline" nativeButton={false} render={<Link href={`/chat/${agent.chatId}`} />}><MessageSquare aria-hidden="true" /> Open its chat</Button>
    </div>
    <div className="whitespace-pre-wrap rounded-xl border border-border bg-card p-3 text-sm">{agent.brief}</div>
    <section aria-label="Runs" className="space-y-2">
      <h2 className="text-sm font-medium">Runs</h2>
      {!runs ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
      {runs && !runs.runs.length ? <p className="text-sm text-muted-foreground">No runs yet.</p> : null}
      <ul className="space-y-1">{(runs?.runs ?? []).map((run) => <li key={run.runId} className="flex flex-wrap items-baseline gap-x-2 rounded-lg border border-border bg-card px-3 py-2 text-sm">
        <span className="font-medium">{RUN_WORDS[run.status]}</span>
        <span className="text-xs text-muted-foreground">{run.kind === "manual" ? "run now" : run.kind} · due {when(run.dueAt)}{run.finishedAt ? ` · ended ${when(run.finishedAt)}` : ""}</span>
        {run.reason ? <span className="w-full text-xs text-muted-foreground">{run.reason}</span> : null}
      </li>)}</ul>
    </section>
  </div>;
}
