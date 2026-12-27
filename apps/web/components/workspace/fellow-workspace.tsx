"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Archive, ArrowLeft, Pause, Play, Plus } from "lucide-react";
import type { TeamRef } from "@tara/sdk";

import { ChatConversation, ConversationSkeleton } from "@/components/chat/chat-conversation";
import { AppsButton } from "@/components/panel/orbit-toggle";
import { DEFAULT_FELLOW_ICON, FellowIcon, FellowIconPicker } from "@/components/workspace/fellow-icon";
import { Button } from "@tara/ui/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@tara/ui/ui/dialog";
import { Input } from "@tara/ui/ui/input";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { SidebarMark } from "@tara/ui/brand/sidebar-mark";
import { useSidebar } from "@tara/ui/ui/sidebar";
import { EVERY, SESSION_MODES, fellowsClient, knownFellows, sessionModeLabel, type Fellow, type Fellows, type FellowsClient, type FellowTask, type TaskSessionMode } from "@/lib/fellows/client";
import { usePings } from "@/lib/live";
import { MayAct } from "@/components/workspace/fellow-may-act";
import { usePanelStore } from "@/stores/panel-store";
import { useTeamStore } from "@/stores/team-store";
import { useWorkspaceStore } from "@/stores/workspace-store";

type Tab = "channel" | "tasks" | "activity" | "settings";

const TABS: readonly [Tab, string][] = [
  ["channel", "Channel"],
  ["tasks", "Tasks"],
  ["activity", "Activity"],
  ["settings", "Settings"],
];

const message = (failure: unknown, fallback: string) => (failure instanceof Error ? failure.message : fallback);
const when = (value: string | null | undefined) => value ? new Date(value).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" }) : "—";

function scheduleText(value: unknown) {
  const schedule = value as { rule?: { kind?: string; seconds?: number; pattern?: string; at?: string }; tz?: string } | null;
  const rule = schedule?.rule;
  if (!rule) return "Scheduled";
  if (rule.kind === "every" && typeof rule.seconds === "number") {
    if (rule.seconds % 3600 === 0) return `Every ${rule.seconds / 3600} h`;
    if (rule.seconds % 60 === 0) return `Every ${rule.seconds / 60} min`;
    return `Every ${rule.seconds} s`;
  }
  if (rule.kind === "cron") return `${rule.pattern ?? "Cron"} · ${schedule?.tz ?? "UTC"}`;
  if (rule.kind === "at" && rule.at) return `Once · ${new Date(rule.at).toLocaleString()}`;
  return "Scheduled";
}

export function FellowWorkspace() {
  const { id } = useParams<{ id: string }>();
  const status = useWorkspaceStore((state) => state.viewer.status);
  if (status === "loading") return <ConversationSkeleton />;
  if (status !== "user") return <div className="flex h-full flex-col items-center justify-center gap-3 px-4 text-center">
    <p className="text-sm text-muted-foreground">Sign in to open your fellows.</p>
    <Button nativeButton={false} render={<Link href={`/login?next=${encodeURIComponent(`/fellows/${id}`)}`} />} variant="outline" size="sm">Sign in</Button>
  </div>;
  return <FellowFinder key={id} id={id} />;
}

/** Whose the fellow is: looked for where the person is, then in Personal and their teams, for a link opened directly. */
function FellowFinder({ id }: { id: string }) {
  // The sidebar has nearly always read it already: then the page opens at once.
  const [home, setHome] = useState<{ team: TeamRef | null } | undefined>(() => {
    const { place, teams } = useTeamStore.getState();
    for (const team of [place, null, ...teams]) {
      const list = knownFellows(team?.id);
      if (list && pickFrom(list, id).fellow) return { team };
    }
  });
  const [atOnce] = useState(home);
  useEffect(() => { if (atOnce) useTeamStore.getState().follow(atOnce.team); }, [atOnce]);
  // Until the list of teams is read, a fellow of one of them cannot be found.
  const loaded = useTeamStore((state) => state.loaded);
  const [problem, setProblem] = useState("");
  const [again, setAgain] = useState(0);
  useEffect(() => {
    if (home) return;
    let stale = false;
    void (async () => {
      const { place } = useTeamStore.getState();
      const seen = new Set<string | undefined>();
      let failure: unknown;
      const look = async (team: TeamRef | null) => {
        if (seen.has(team?.id)) return false;
        seen.add(team?.id);
        try {
          const { fellows, shared } = await fellowsClient(team?.id).look();
          if (stale || (shared?.id !== id && !fellows.some((fellow) => fellow.id === id))) return stale;
          useTeamStore.getState().follow(team);
          setHome({ team });
          return true;
        } catch (caught) {
          failure ??= caught;
          return false;
        }
      };
      if (await look(place) || await look(null)) return;
      if (!loaded) {
        // It is read again once the list is there; without it, only a failure can be told.
        if (failure && !stale) setProblem(message(failure, "Could not load this fellow."));
        return;
      }
      for (const team of useTeamStore.getState().teams) if (await look(team)) return;
      if (stale) return;
      if (failure) setProblem(message(failure, "Could not load this fellow."));
      else setHome({ team: place });
    })();
    return () => { stale = true; };
  }, [id, home, loaded, again]);
  if (home) return <FellowWorkspaceInner key={home.team?.id} id={id} team={home.team} />;
  if (!problem) return <ConversationSkeleton />;
  return <LoadProblem text={problem} onRetry={() => { setProblem(""); setAgain((count) => count + 1); }} />;
}

function LoadProblem({ text, onRetry }: { text: string; onRetry: () => void }) {
  return <div className="flex h-full flex-col items-center justify-center gap-3 px-4 text-center">
    <p className="text-sm text-muted-foreground">Could not load this fellow.</p>
    <p role="alert" className="max-w-sm text-xs text-destructive">{text}</p>
    <Button type="button" variant="outline" size="sm" onClick={onRetry}>Try again</Button>
  </div>;
}

/** The fellow in what was read, and what this person may do with it. */
const pickFrom = (list: Fellows, id: string) => ({
  fellow: (list.shared?.id === id ? list.shared : list.fellows.find((item) => item.id === id)) ?? null,
  shared: list.shared?.id === id,
  manages: list.shared?.id !== id || list.lead,
  on: list.on,
  every: list.every,
});

function FellowWorkspaceInner({ id, team }: { id: string; team: TeamRef | null }) {
  const router = useRouter();
  const sidebar = useSidebar();
  const teamId = team?.id;
  const api = useMemo(() => fellowsClient(teamId), [teamId]);
  const browse = () => {
    if (!team) return usePanelStore.getState().browse();
    useTeamStore.getState().home();
    usePanelStore.getState().setOpen(true, false);
  };
  const pings = usePings();
  const [found, setFound] = useState<ReturnType<typeof pickFrom> | undefined>(() => {
    const list = knownFellows(teamId);
    const last = list ? pickFrom(list, id) : null;
    // Missing from an old list proves nothing: the new one says.
    return last?.fellow ? last : undefined;
  });
  const { shared = false, manages = true, on = true, every: pace = 0 } = found ?? {};
  const fellow = found?.fellow;
  const choices = EVERY.filter((item) => item.minutes >= pace);
  const payer = team ? `${team.name}’s credit` : "your credit";
  const [tab, setTab] = useState<Tab>("channel");
  const [error, setError] = useState("");
  const [loadProblem, setLoadProblem] = useState("");
  const [again, setAgain] = useState(0);
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [taskChat, setTaskChat] = useState<{ id: string; title: string } | null>(null);

  // Add task form
  const [taskBrief, setTaskBrief] = useState("");
  const [taskEvery, setTaskEvery] = useState(0);
  const [mayAct, setMayAct] = useState(true);
  const [taskMode, setTaskMode] = useState<TaskSessionMode>("fresh");

  const reload = useCallback(async () => {
    const next = pickFrom(await api.list(), id);
    setFound(next);
    setLoadProblem("");
    return next.fellow;
  }, [api, id]);

  useEffect(() => {
    let stale = false;
    const read = () => api.look().then(
      (list) => { if (!stale) { setFound(pickFrom(list, id)); setLoadProblem(""); } },
      // A failed request is not proof the Fellow is gone: keep what is on screen and let the person retry.
      (failure) => { if (!stale) setLoadProblem(message(failure, "Could not load this fellow.")); },
    );
    void read();
    const timer = setInterval(() => { void read(); }, 5000);
    return () => { stale = true; clearInterval(timer); };
  }, [api, id, pings, again]);

  // Its page is in front of them: what it told them is seen. The core writes and says nothing when nothing was new.
  const here = fellow?.id;
  useEffect(() => {
    if (here && document.visibilityState === "visible") void api.seen(here).catch(() => {});
  }, [api, here, pings]);

  const togglePause = async () => {
    if (!fellow) return;
    setBusy(true);
    setError("");
    try {
      if (fellow.enabled) await api.pause(fellow.id);
      else await api.resume(fellow.id);
      await reload();
    } catch (failure) {
      setError(message(failure, "Could not change the fellow"));
    } finally {
      setBusy(false);
    }
  };

  const confirmDelete = async () => {
    if (!fellow) return;
    setBusy(true);
    setError("");
    try {
      await api.remove(fellow.id);
      setDeleting(false);
      router.push("/chat");
    } catch (failure) {
      setError(message(failure, "Could not delete the fellow"));
    } finally {
      setBusy(false);
    }
  };

  const addTask = async (event: FormEvent) => {
    event.preventDefault();
    if (!fellow || !taskBrief.trim()) return;
    setBusy(true);
    setError("");
    try {
      await api.addTask(fellow.id, taskBrief, choices[taskEvery].rule, Intl.DateTimeFormat().resolvedOptions().timeZone, taskMode, mayAct && !team);
      setTaskBrief("");
      setTaskMode("fresh");
      await reload();
    } catch (failure) {
      setError(message(failure, "Could not add the task"));
    } finally {
      setBusy(false);
    }
  };

  const stopTask = async (taskId: string) => {
    setBusy(true);
    setError("");
    try {
      await api.stopTask(taskId);
      await reload();
    } catch (failure) {
      setError(message(failure, "Could not stop the task"));
    } finally {
      setBusy(false);
    }
  };

  const openTask = (task: FellowTask, sessionId = task.chatId) => {
    if (sessionId) setTaskChat({ id: sessionId, title: task.brief });
  };

  if (fellow === undefined) {
    if (!loadProblem) return <ConversationSkeleton />;
    return <LoadProblem text={loadProblem} onRetry={() => { setLoadProblem(""); setAgain((count) => count + 1); }} />;
  }
  if (fellow === null) return <div className="flex h-full flex-col items-center justify-center gap-3 px-4 text-center">
    <p className="text-sm text-muted-foreground">{team ? `This fellow is not in ${team.name}, or it is not yours.` : "This fellow is not in your account."}</p>
    <Button nativeButton={false} render={<Link href="/chat" />} variant="outline" size="sm">Back to chat</Button>
  </div>;

  const subtitle = !on ? "Channel · turned off in this team" : fellow.tasks.length === 0 ? "Channel · no tasks yet" : !fellow.enabled ? `Channel · ${fellow.pausedReason ?? "Paused"}` : fellow.nextRunAt ? `Channel · next ${when(fellow.nextRunAt)}` : "Channel · done";

  return <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
    <header className="@container flex h-14 shrink-0 items-center gap-2 px-3 sm:px-4">
      <Button type="button" variant="ghost" size="icon-sm" className={`group/mark h-10 w-auto min-w-10 rounded-lg px-2 sm:h-8 sm:min-w-8 ${sidebar.open ? "md:hidden" : ""}`} aria-label="Open sidebar" title="Open sidebar" onClick={sidebar.toggleSidebar}>
        <SidebarMark />
      </Button>
      <FellowIcon icon={fellow.icon} className="size-9" />
      <div className="min-w-0 flex-1">
        <h1 className="truncate text-sm font-semibold leading-5">{fellow.name}</h1>
        <p className="truncate text-xs leading-4 text-muted-foreground">{subtitle}</p>
      </div>
      <div className="ml-auto flex shrink-0 items-center gap-1">
        {manages ? <><Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void togglePause()} className="h-8 gap-1.5 rounded-pill px-3">
          {fellow.enabled ? <Pause className="size-3.5" aria-hidden="true" /> : <Play className="size-3.5" aria-hidden="true" />}
          <span className="hidden sm:inline">{fellow.enabled ? "Pause" : "Resume"}</span>
        </Button>
        <Button type="button" variant="ghost" size="icon-sm" className="size-8 text-muted-foreground hover:text-foreground" aria-label="Retire fellow" title="Retire fellow" onClick={() => { setError(""); setDeleting(true); }}>
          <Archive className="size-4" aria-hidden="true" />
        </Button></> : null}
        <span className="lg:hidden"><AppsButton onOpen={browse} /></span>
      </div>
    </header>

    {error || loadProblem ? <p role="alert" className="mx-3 mt-3 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive sm:mx-4">{error || loadProblem}</p> : null}

    {taskChat ? <>
      <div className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-2 sm:px-4">
        <Button type="button" variant="ghost" size="sm" onClick={() => setTaskChat(null)} className="h-8 gap-1.5 rounded-pill px-2.5 text-xs"><ArrowLeft className="size-3.5" aria-hidden="true" /> Back</Button>
        <p className="min-w-0 flex-1 truncate text-sm font-medium">Task session · {taskChat.title}</p>
      </div>
      <div className="flex min-h-0 flex-1 flex-col">
        <ChatConversation sessionId={taskChat.id} hideHeader shared={shared} manages={manages} readOnly={!manages} refreshKey={pings} placeholder={`Message ${fellow.name} in this task…`} />
      </div>
    </> : <>
      <div className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-border px-3 sm:px-4" role="tablist" aria-label="Fellow workspace">
        {TABS.filter(([value]) => manages || value !== "settings").map(([value, label]) => <button
          key={value}
          type="button"
          role="tab"
          aria-selected={tab === value}
          onClick={() => setTab(value)}
          className={`shrink-0 border-b-2 px-2.5 pb-2 pt-1 text-sm font-medium transition-colors ${tab === value ? "border-accent text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"}`}
        >{label}</button>)}
      </div>

      <div className={tab === "channel" ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
        <ChatConversation sessionId={fellow.id} hideHeader shared={shared} manages={manages} refreshKey={pings} placeholder={`Message ${fellow.name}…`} onOpenSession={(sessionId, title) => setTaskChat({ id: sessionId, title })} />
      </div>

    {tab === "tasks" ? <ScrollArea className="flex-1">
      <div className="mx-auto w-full max-w-3xl space-y-4 p-4 sm:p-6">
        <div>
          <h2 className="text-sm font-semibold">Tasks</h2>
          <p className="mt-1 text-sm text-muted-foreground">Each task has its own schedule and session mode. Fresh gives every run a new session so context stays small; continuous keeps one session for work that needs history. A short update posts back to the channel when a run finishes.</p>
        </div>
        {fellow.tasks.length ? <ul className="space-y-2">{fellow.tasks.map((task) => <TaskRow key={task.id} task={task} busy={busy} onStop={manages ? () => void stopTask(task.id) : undefined} onOpen={(sessionId) => openTask(task, sessionId)} />)}</ul>
          : <p className="rounded-xl border border-dashed border-border p-4 text-sm text-muted-foreground">{manages ? "No tasks yet. Add one below." : "No tasks yet."}</p>}
        {manages ? null : <p className="text-sm text-muted-foreground">The owner and admins set what {fellow.name} does on a schedule. Ask it for something once in its channel.</p>}
        {!manages || !on ? null : <form onSubmit={addTask} className="space-y-3 rounded-xl border border-border bg-card p-4">
          <h3 className="text-sm font-medium">Add a task</h3>
          <textarea aria-label="Task brief" placeholder="What should it do each run?" maxLength={4000} rows={3} value={taskBrief} onChange={(event) => setTaskBrief(event.target.value)} className="w-full rounded-lg border border-input bg-transparent px-3 py-2 text-sm" />
          <select aria-label="How often" value={taskEvery} onChange={(event) => setTaskEvery(Number(event.target.value))} className="h-9 w-full rounded-lg border border-input bg-transparent px-2 text-sm">
            {choices.map((item, index) => <option key={item.label} value={index}>{item.label}</option>)}
          </select>
          <label className="block space-y-1">
            <span className="text-xs font-medium text-muted-foreground">Session</span>
            <select aria-label="Session mode" value={taskMode} onChange={(event) => setTaskMode(event.target.value as TaskSessionMode)} className="h-9 w-full rounded-lg border border-input bg-transparent px-2 text-sm">
              {SESSION_MODES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
            </select>
            <span className="block text-xs text-muted-foreground">{SESSION_MODES.find((item) => item.value === taskMode)?.hint}</span>
          </label>
          {team ? null : <MayAct value={mayAct} onChange={setMayAct} />}
          <p className="text-xs text-muted-foreground">{choices[taskEvery]?.label}: each run is a model call on {payer}.</p>
          <Button type="submit" variant="accent" disabled={busy || !taskBrief.trim()} className="gap-1.5"><Plus className="size-4" aria-hidden="true" /> Add task</Button>
        </form>}
      </div>
    </ScrollArea> : null}

    {tab === "activity" ? <ScrollArea className="flex-1">
      <div className="mx-auto w-full max-w-3xl space-y-4 p-4 sm:p-6">
        <div>
          <h2 className="text-sm font-semibold">Activity</h2>
          <p className="mt-1 text-sm text-muted-foreground">Runs and scheduled work for this Fellow. Open a task session to audit its runs and tool calls.</p>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label="Runs so far" value={String(fellow.runs)} />
          <Stat label="Last run" value={when(fellow.lastRunAt)} />
          <Stat label="Next run" value={fellow.nextRunAt ? when(fellow.nextRunAt) : "—"} />
          <Stat label="Runs a day" value={String(fellow.maxPerDay)} />
        </div>
        <div className="space-y-2">
          <h3 className="text-sm font-medium">By task</h3>
          {fellow.tasks.length ? <ul className="space-y-2">{fellow.tasks.map((task) => <li key={task.id} className="rounded-xl border border-border bg-card p-3">
            <p className="whitespace-pre-wrap break-words text-sm font-medium">{task.brief}</p>
            <p className="mt-1 text-xs text-muted-foreground">{scheduleText(task.schedule)} · {sessionModeLabel(task.sessionMode)}{task.mayAct ? " · acts without asking" : ""} · {task.runs} {task.runs === 1 ? "run" : "runs"} · {task.sessionCount ?? task.sessions?.length ?? 0} {task.sessionCount === 1 ? "session" : "sessions"} · last {when(task.lastRunAt)}</p>
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              {task.chatId ? <Button type="button" variant="outline" size="sm" onClick={() => openTask(task)} className="h-8 text-xs">Open latest</Button> : null}
              <span className={`rounded-pill px-2 py-0.5 text-[11px] font-medium ${task.enabled ? "bg-accent/15 text-accent" : "bg-muted text-muted-foreground"}`}>{task.enabled ? (task.nextRunAt ? `Next ${when(task.nextRunAt)}` : "Active") : (task.pausedReason ?? "Stopped")}</span>
            </div>
          </li>)}</ul> : <p className="rounded-xl border border-dashed border-border p-4 text-sm text-muted-foreground">No tasks yet.</p>}
        </div>
      </div>
    </ScrollArea> : null}

    {tab === "settings" ? <ScrollArea className="flex-1">
      <SettingsPanel key={fellow.id} api={api} fellow={fellow} busy={busy} setBusy={setBusy} setError={setError} onSaved={reload} />
    </ScrollArea> : null}
    </>}

    <Dialog open={deleting} onOpenChange={(open) => { setDeleting(open); if (!open) setError(""); }}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>Retire this fellow?</DialogTitle>
          <DialogDescription>“{fellow.name}” stops its tasks and leaves the active Fellows list. Its tasks, channel history and Brain record are kept.</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => { setDeleting(false); setError(""); }}>Cancel</Button>
          <Button type="button" variant="destructive" disabled={busy} onClick={() => void confirmDelete()}>{busy ? "Retiring…" : "Retire fellow"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </div>;
}

function SettingsPanel({ api, fellow, busy, setBusy, setError, onSaved }: {
  api: FellowsClient;
  fellow: Fellow;
  busy: boolean;
  setBusy: (busy: boolean) => void;
  setError: (error: string) => void;
  onSaved: () => Promise<Fellow | null>;
}) {
  const [name, setName] = useState(fellow.name);
  const [brief, setBrief] = useState(fellow.brief);
  const [icon, setIcon] = useState(fellow.icon || DEFAULT_FELLOW_ICON);
  const [maxPerDay, setMaxPerDay] = useState(String(fellow.maxPerDay));

  const save = async (event: FormEvent) => {
    event.preventDefault();
    const perDay = Number(maxPerDay);
    if (!Number.isInteger(perDay) || perDay < 1 || perDay > 500) {
      setError("Runs a day is 1 to 500");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await api.update(fellow.id, { name, brief, icon, maxPerDay: perDay });
      await onSaved();
    } catch (failure) {
      setError(message(failure, "Could not save the fellow"));
    } finally {
      setBusy(false);
    }
  };

  return <form onSubmit={save} className="mx-auto w-full max-w-2xl space-y-4 p-4 sm:p-6">
    <div>
      <h2 className="text-sm font-semibold">Fellow settings</h2>
      <p className="mt-1 text-sm text-muted-foreground">Who this Fellow is and how it works. Changes apply from its next run.</p>
    </div>
    <div className="space-y-1.5">
      <span className="text-xs font-medium text-muted-foreground">Icon</span>
      <FellowIconPicker value={icon} onChange={setIcon} />
    </div>
    <label className="block space-y-1.5">
      <span className="text-xs font-medium text-muted-foreground">Name</span>
      <Input aria-label="Name" maxLength={60} value={name} onChange={(event) => setName(event.target.value)} />
    </label>
    <label className="block space-y-1.5">
      <span className="text-xs font-medium text-muted-foreground">About it</span>
      <textarea aria-label="About it" maxLength={4000} rows={4} value={brief} onChange={(event) => setBrief(event.target.value)} className="w-full rounded-lg border border-input bg-transparent px-3 py-2 text-sm" />
    </label>
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="block space-y-1.5">
        <span className="text-xs font-medium text-muted-foreground">Runs a day</span>
        <Input aria-label="Runs a day" type="number" min={1} max={500} value={maxPerDay} onChange={(event) => setMaxPerDay(event.target.value)} />
      </label>
      <div className="space-y-1.5">
        <span className="text-xs font-medium text-muted-foreground">Model</span>
        <div className="flex h-9 items-center rounded-lg border border-border bg-muted/40 px-3 text-sm text-muted-foreground">{fellow.model}</div>
      </div>
    </div>
    <Button type="submit" variant="accent" disabled={busy || !name.trim() || !brief.trim()}>Save changes</Button>
  </form>;
}

function Stat({ label, value }: { label: string; value: string }) {
  return <div className="rounded-xl border border-border bg-card p-3">
    <p className="text-xs text-muted-foreground">{label}</p>
    <p className="mt-1 truncate text-sm font-medium" title={value}>{value}</p>
  </div>;
}

function TaskRow({ task, busy, onStop, onOpen }: { task: FellowTask; busy: boolean; onStop?: () => void; onOpen: (sessionId?: string) => void }) {
  const [showSessions, setShowSessions] = useState(false);
  const sessions = task.sessions ?? [];
  const total = task.sessionCount ?? sessions.length;
  return <li className="rounded-xl border border-border bg-card p-3">
    <p className="whitespace-pre-wrap break-words text-sm font-medium">{task.brief}</p>
    <p className="mt-1 text-xs text-muted-foreground">{scheduleText(task.schedule)} · {sessionModeLabel(task.sessionMode)}{task.mayAct ? " · acts without asking" : ""} · {task.runs} {task.runs === 1 ? "run" : "runs"} · {total} {total === 1 ? "session" : "sessions"}{task.enabled && task.nextRunAt ? ` · next ${when(task.nextRunAt)}` : ""}</p>
    <div className="mt-2 flex flex-wrap items-center gap-1.5">
      {task.chatId ? <Button type="button" variant="outline" size="sm" onClick={() => onOpen()} className="h-8 text-xs">Open latest</Button> : null}
      {total > 1 ? <Button type="button" variant="ghost" size="sm" onClick={() => setShowSessions((open) => !open)} className="h-8 text-xs">{showSessions ? "Hide sessions" : `Sessions (${total})`}</Button> : null}
      {task.enabled ? (onStop ? <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={onStop} className="h-8 text-xs">Stop</Button> : null)
        : <span className="rounded-pill bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">{task.pausedReason ?? "Stopped"}</span>}
    </div>
    {showSessions ? <ul className="mt-3 space-y-1 border-t border-border pt-2">
      {sessions.map((session) => <li key={session.id} className="flex items-center gap-2 rounded-lg px-1 py-1">
        <div className="min-w-0 flex-1">
          <p className="truncate text-xs font-medium">{session.run ? `Run ${session.run}` : "Task session"}{session.status ? ` · ${session.status}` : ""}</p>
          <p className="truncate text-[11px] text-muted-foreground">{session.runAt ? when(session.runAt) : "No runs yet"}{session.summary ? ` · ${session.summary}` : ""}</p>
        </div>
        <Button type="button" variant="ghost" size="xs" onClick={() => onOpen(session.id)} className="h-7 text-xs">Open</Button>
      </li>)}
    </ul> : null}
  </li>;
}
