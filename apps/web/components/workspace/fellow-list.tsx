"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Archive, Ellipsis, ListPlus, Pause, Pencil, Play, UserRoundCheck } from "lucide-react";
import type { TeamRef } from "@tara/sdk";

import { Button } from "@tara/ui/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@tara/ui/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@tara/ui/ui/dropdown-menu";
import { Input } from "@tara/ui/ui/input";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "@tara/ui/ui/sidebar";
import { DEFAULT_FELLOW_ICON, FellowIcon, FellowIconPicker } from "@/components/workspace/fellow-icon";
import { EVERY, SESSION_MODES, fellowsClient, knownFellows, sessionModeLabel, type Fellow, type Fellows, type OtherFellow, type TaskSessionMode } from "@/lib/fellows/client";
import { newFellowRun, playFellowChime } from "@/lib/fellow-sound";
import { usePings } from "@/lib/live";
import { FoldHeading } from "@/components/workspace/fold-heading";
import { useFolded } from "@/hooks/use-folded";
import { MayAct } from "@/components/workspace/fellow-may-act";
import { usePanelStore } from "@/stores/panel-store";
import { useTeamStore } from "@/stores/team-store";

/** With more than this the rest wait behind "Show more", so the chats stay in reach. */
const FEW = 5;

const message = (failure: unknown, fallback: string) => (failure instanceof Error ? failure.message : fallback);
const nextRun = (value: string | null) => (value ? `Next ${new Date(value).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" })}` : "Done");

/** When it runs next, in the least room: the time today, else the day too. */
const shortRun = (value: string) => {
  const at = new Date(value);
  return at.toLocaleString([], { ...(at.toDateString() === new Date().toDateString() ? {} : { weekday: "short" }), hour: "numeric", minute: "2-digit" });
};

/**
 * Fellows like a messenger's contacts, above the sessions: one line each, a picture, a name, when it next runs, and controls. In a team:
 * the shared one first, then the person's own there, and for the owner and admins the names of the others'.
 */
export function FellowList({ team, activeId, onNavigate, onDeleted }: { team?: TeamRef; activeId?: string; onNavigate: () => void; onDeleted: (id: string) => void }) {
  const pings = usePings();
  const teamId = team?.id;
  const [found, setFound] = useState<Fellows | null>(() => knownFellows(teamId));
  const [all, setAll] = useState(false);
  const [folded, fold] = useFolded("fellows");
  const api = useMemo(() => fellowsClient(teamId), [teamId]);
  const { shared = null, others = [], on = true, each = null, every: pace = 0, lead = !team } = found ?? {};
  const fellows = [...(shared ? [shared] : []), ...(found?.fellows ?? [])];
  const mayChange = (fellow: Fellow) => fellow.id !== shared?.id || lead;
  // What a new one may be: the team's shared one, one of the person's own, or either.
  const mayShare = Boolean(team) && lead && !shared;
  const mayOwn = each === null || (found?.fellows.length ?? 0) < each;
  const choices = EVERY.filter((item) => item.minutes >= pace);
  const payer = team ? `${team.name}’s credit` : "your credit";
  const [forTeam, setForTeam] = useState(false);
  const sharing = mayShare && (forTeam || !mayOwn);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [brief, setBrief] = useState("");
  const [icon, setIcon] = useState(DEFAULT_FELLOW_ICON);
  const [task, setTask] = useState("");
  const [every, setEvery] = useState(0);
  const [taskMode, setTaskMode] = useState<TaskSessionMode>("fresh");
  const [editing, setEditing] = useState<Fellow | null>(null);
  const [editName, setEditName] = useState("");
  const [editBrief, setEditBrief] = useState("");
  const [editIcon, setEditIcon] = useState(DEFAULT_FELLOW_ICON);
  const [editMax, setEditMax] = useState("24");
  const [taskFellow, setTaskFellow] = useState<Fellow | null>(null);
  const [taskBrief, setTaskBrief] = useState("");
  const [taskEvery, setTaskEvery] = useState(0);
  // On to begin with: a task is written to be done. In a team it does not exist.
  const [mayAct, setMayAct] = useState(true);
  const [addTaskMode, setAddTaskMode] = useState<TaskSessionMode>("fresh");
  const [deleting, setDeleting] = useState<Pick<Fellow, "id" | "name"> | null>(null);
  const [error, setError] = useState("");
  const [loadProblem, setLoadProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const seenRuns = useRef<Map<string, number> | null>(null);

  const remember = useCallback((list: Fellow[]) => {
    if (newFellowRun(seenRuns.current, list)) playFellowChime();
    seenRuns.current = new Map(list.map((fellow) => [fellow.id, fellow.runs]));
  }, []);

  const reload = useCallback(async () => {
    const next = await api.list();
    const list = [...(next.shared ? [next.shared] : []), ...next.fellows];
    remember(list);
    setFound(next);
    setLoadProblem("");
    return list;
  }, [api, remember]);

  useEffect(() => {
    let stale = false;
    const read = () => api.look().then(
      (next) => { if (!stale) { remember([...(next.shared ? [next.shared] : []), ...next.fellows]); setFound(next); setLoadProblem(""); } },
      (failure) => { if (!stale) setLoadProblem(message(failure, "Could not load fellows")); },
    );
    void read();
    const onFocus = () => { void read(); };
    window.addEventListener("focus", onFocus);
    return () => { stale = true; window.removeEventListener("focus", onFocus); };
  }, [api, pings, remember]);

  const create = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api.create({ name, brief, icon, ...(sharing ? { shared: true } : {}) }, task.trim() ? { brief: task, rule: choices[every].rule, sessionMode: taskMode, mayAct: mayAct && !team } : null, Intl.DateTimeFormat().resolvedOptions().timeZone);
      setOpen(false);
      setName("");
      setBrief("");
      setIcon(DEFAULT_FELLOW_ICON);
      setTask("");
      setForTeam(false);
      setTaskMode("fresh");
      void reload();
    } catch (failure) {
      setError(message(failure, "Could not make the fellow"));
    } finally {
      setBusy(false);
    }
  };

  const startEdit = (fellow: Fellow) => {
    setError("");
    setEditName(fellow.name);
    setEditBrief(fellow.brief);
    setEditIcon(fellow.icon || DEFAULT_FELLOW_ICON);
    setEditMax(String(fellow.maxPerDay));
    setEditing(fellow);
  };

  const saveEdit = async (event: FormEvent) => {
    event.preventDefault();
    if (!editing) return;
    const maxPerDay = Number(editMax);
    if (!Number.isInteger(maxPerDay) || maxPerDay < 1 || maxPerDay > 500) {
      setError("Runs a day is 1 to 500");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await api.update(editing.id, { name: editName, brief: editBrief, icon: editIcon, maxPerDay });
      setEditing(null);
      void reload();
    } catch (failure) {
      setError(message(failure, "Could not save the fellow"));
    } finally {
      setBusy(false);
    }
  };

  const togglePause = async (fellow: Pick<Fellow, "id" | "enabled">) => {
    setBusy(true);
    setError("");
    try {
      if (fellow.enabled) await api.pause(fellow.id);
      else await api.resume(fellow.id);
      void reload();
    } catch (failure) {
      setLoadProblem(message(failure, "Could not change the fellow"));
    } finally {
      setBusy(false);
    }
  };

  const startTask = (fellow: Fellow) => {
    setError("");
    setTaskBrief("");
    setTaskEvery(0);
    setAddTaskMode("fresh");
    setTaskFellow(fellow);
  };

  const saveTask = async (event: FormEvent) => {
    event.preventDefault();
    if (!taskFellow) return;
    setBusy(true);
    setError("");
    try {
      await api.addTask(taskFellow.id, taskBrief, choices[taskEvery].rule, Intl.DateTimeFormat().resolvedOptions().timeZone, addTaskMode, mayAct && !team);
      setTaskFellow(null);
      void reload();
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
      const list = await reload();
      if (editing) setEditing(list.find((fellow) => fellow.id === editing.id) ?? null);
    } catch (failure) {
      setError(message(failure, "Could not stop the task"));
    } finally {
      setBusy(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleting) return;
    setBusy(true);
    setError("");
    try {
      await api.remove(deleting.id);
      const id = deleting.id;
      setDeleting(null);
      if (activeId === id) onDeleted(id);
      void reload();
    } catch (failure) {
      setError(message(failure, "Could not delete the fellow"));
    } finally {
      setBusy(false);
    }
  };

  const adopt = async (fellow: OtherFellow) => {
    setBusy(true);
    try {
      await api.adopt(fellow.id);
      void reload();
    } catch (failure) {
      setLoadProblem(message(failure, "Could not hand the tasks over"));
    } finally {
      setBusy(false);
    }
  };

  // In a team that has them off there is nothing to make, only the way to turn them on.
  if (team && !found && !loadProblem) return null;
  const off = Boolean(team) && !on;
  const hidden = off && !lead && fellows.length === 0;
  if (hidden) return null;

  const count = fellows.length + others.length;
  // The open one is never hidden behind "Show more".
  const cut = !all && count > FEW + 1;
  const listed = cut ? fellows.filter((fellow, index) => index < FEW || fellow.id === activeId) : fellows;
  const rest = cut ? others.slice(0, Math.max(0, FEW - fellows.length)) : others;

  const subtitle = (fellow: Fellow) => {
    if (off) return "Off";
    if (fellow.tasks.length === 0) return "No tasks";
    if (!fellow.enabled) return fellow.pausedReason ?? "Paused";
    return fellow.nextRunAt ? shortRun(fellow.nextRunAt) : "Done";
  };

  return <section aria-label="Fellows" className="pt-1">
    <div className="flex min-h-8 items-center justify-between">
      {count ? <FoldHeading name="Fellows" folded={folded} count={count} onToggle={fold} /> : <h2 className="min-w-0 flex-1 px-2 text-xs font-medium text-muted-foreground">Fellows</h2>}
      {folded || off || !(mayOwn || mayShare) ? null : <Button type="button" variant="ghost" size="xs" className="h-9 text-muted-foreground hover:bg-sidebar-accent hover:text-foreground sm:h-7" title="Create a fellow: a helper with its own work and times" onClick={() => { setError(""); setOpen(true); }}>New fellow</Button>}
    </div>
    {loadProblem ? <p role="alert" className="px-2 pb-1 text-xs text-destructive">{loadProblem}</p> : null}
    {folded ? null : <><SidebarMenu id="fellow-rows">{listed.map((fellow) => <SidebarMenuItem key={fellow.id} data-active={activeId === fellow.id} className="tara-side-row group/row flex items-center rounded-lg transition-colors duration-150 hover:bg-sidebar-accent/60 data-[active=true]:bg-sidebar-accent">
      <SidebarMenuButton className="h-10 min-w-0 flex-1 gap-2 rounded-lg bg-transparent px-2 sm:h-8 hover:bg-transparent active:bg-transparent" render={<Link href={`/fellows/${fellow.id}`} onClick={onNavigate} aria-current={activeId === fellow.id ? "page" : undefined} />}>
        <FellowIcon icon={fellow.icon} className="size-5 transition-transform duration-300 group-hover/row:scale-110 group-hover/row:-rotate-12" />
        <span className="min-w-0 flex-1 truncate text-sm text-sidebar-foreground/85 group-hover/row:text-sidebar-foreground group-focus-within/row:text-sidebar-foreground group-data-[active=true]/row:text-sidebar-foreground sm:text-[13px]" title={fellow.name}>{fellow.name}</span>
        <span className={`max-w-1/2 shrink-0 truncate text-xs tabular-nums text-muted-foreground ${mayChange(fellow) ? "[@media(hover:hover)]:group-hover/row:opacity-0 [@media(hover:hover)]:group-focus-within/row:opacity-0 [@media(hover:hover)]:group-has-aria-expanded/row:opacity-0" : ""}`} title={subtitle(fellow)}>{fellow.id === shared?.id ? "Everyone’s · " : ""}{subtitle(fellow)}</span>
      </SidebarMenuButton>
      {mayChange(fellow) ? <DropdownMenu>
        <DropdownMenuTrigger render={<Button type="button" variant="ghost" size="icon-sm" className="mr-0.5 size-9 shrink-0 text-muted-foreground hover:bg-sidebar-accent aria-expanded:opacity-100! sm:size-7 [@media(hover:hover)]:absolute [@media(hover:hover)]:right-0 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover/row:opacity-100 [@media(hover:hover)]:group-focus-within/row:opacity-100" aria-label={`Actions for ${fellow.name}`} title="Fellow actions" />}>
          <Ellipsis className="size-4" aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent className="tara-side-pop origin-(--transform-origin)" align="end">
          <DropdownMenuItem onClick={() => startEdit(fellow)}><Pencil aria-hidden="true" /> Edit fellow</DropdownMenuItem>
          <DropdownMenuItem onClick={() => startTask(fellow)}><ListPlus aria-hidden="true" /> Add task</DropdownMenuItem>
          <DropdownMenuItem disabled={busy} onClick={() => void togglePause(fellow)}>{fellow.enabled ? <><Pause aria-hidden="true" /> Pause</> : <><Play aria-hidden="true" /> Resume</>}</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => { setError(""); setDeleting(fellow); }}><Archive aria-hidden="true" /> Retire fellow</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu> : null}
    </SidebarMenuItem>)}
    {rest.map((fellow) => <SidebarMenuItem key={fellow.id} className="flex h-10 items-center gap-2 pl-2 sm:h-8">
      <FellowIcon icon={fellow.icon} className="size-5 opacity-70" />
      <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground sm:text-[13px]">{fellow.name}</span>
      <span className="max-w-1/2 shrink-0 truncate text-xs text-muted-foreground">{fellow.maker}{fellow.left ? " left · stopped" : fellow.enabled ? "’s" : `’s · ${fellow.pausedReason ?? "Paused"}`}</span>
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button type="button" variant="ghost" size="icon-sm" className="size-9 shrink-0 text-muted-foreground hover:bg-sidebar-accent sm:size-7" aria-label={`Actions for ${fellow.maker}’s ${fellow.name}`} title="Fellow actions" />}>
          <Ellipsis className="size-4" aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent className="tara-side-pop origin-(--transform-origin)" align="end">
          {fellow.left ? <>
            {shared && on ? <DropdownMenuItem disabled={busy} onClick={() => void adopt(fellow)}><UserRoundCheck aria-hidden="true" /> Give its tasks to {shared.name}</DropdownMenuItem> : null}
            <DropdownMenuItem onClick={() => { setError(""); setDeleting(fellow); }}><Archive aria-hidden="true" /> Retire fellow</DropdownMenuItem>
          </> : <DropdownMenuItem disabled={busy} onClick={() => void togglePause(fellow)}>{fellow.enabled ? <><Pause aria-hidden="true" /> Pause</> : <><Play aria-hidden="true" /> Resume</>}</DropdownMenuItem>}
        </DropdownMenuContent>
      </DropdownMenu>
    </SidebarMenuItem>)}</SidebarMenu>
    {count > FEW + 1 ? <button type="button" aria-expanded={all} aria-controls="fellow-rows" onClick={() => setAll(!all)} className="flex min-h-10 w-full items-center rounded-lg px-2 text-xs text-muted-foreground outline-none hover:bg-sidebar-accent/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring sm:min-h-8">{all ? "Show fewer" : `Show ${count - listed.length - rest.length} more`}</button> : null}</>}
    {off && lead ? <p className="px-2 pb-1 text-xs leading-5 text-muted-foreground">Fellows are off in this team. <button type="button" className="min-h-6 underline underline-offset-2 hover:text-foreground" onClick={() => { onNavigate(); useTeamStore.getState().launch("team-credit"); usePanelStore.getState().setOpen(true, false); }}>Turn them on</button></p> : null}

    <Dialog open={open} onOpenChange={(next) => { setOpen(next); if (!next) setError(""); }}>
      <DialogContent className="max-w-sm">
        <DialogHeader><DialogTitle>Create a fellow</DialogTitle></DialogHeader>
        <form onSubmit={create} className="space-y-3">
          {team && mayShare && mayOwn ? <fieldset className="grid grid-cols-2 gap-2">
            <legend className="sr-only">Whose fellow is it?</legend>
            {[[false, "Only mine"], [true, "The whole team’s"]].map(([value, label]) => <label key={String(value)} className="flex min-h-11 cursor-pointer items-center justify-center rounded-lg border border-border px-2 text-center text-sm has-checked:border-accent has-checked:bg-accent/10 has-focus-visible:ring-2 has-focus-visible:ring-ring">
              <input type="radio" name="whose" className="sr-only" checked={forTeam === value} onChange={() => setForTeam(value as boolean)} />{label}
            </label>)}
          </fieldset> : null}
          {team ? <p className="text-xs text-muted-foreground">{sharing ? "Everyone in the team reads it and talks to it. You and the admins set its tasks." : "Only you talk to it. The team sees its name and what it is for, in the Brain."}</p>
            : <p className="text-xs text-muted-foreground">A fellow works for you on a schedule, even while you are away.</p>}
          <div className="space-y-1.5">
            <span className="text-xs font-medium text-muted-foreground">Icon</span>
            <FellowIconPicker value={icon} onChange={setIcon} />
          </div>
          <Input autoFocus aria-label="Name" placeholder="Name" maxLength={60} value={name} onChange={(event) => setName(event.target.value)} />
          <textarea aria-label="About it" placeholder="Who is it and how does it work?" maxLength={4000} rows={3} value={brief} onChange={(event) => setBrief(event.target.value)} className="w-full rounded-lg border border-input bg-transparent px-3 py-2 text-sm" />
          <textarea aria-label="A first task" placeholder="A first task (optional). It can do many, each on its own schedule; add more from its menu." maxLength={4000} rows={3} value={task} onChange={(event) => setTask(event.target.value)} className="w-full rounded-lg border border-input bg-transparent px-3 py-2 text-sm" />
          {task.trim() ? <>
            <select aria-label="How often" value={every} onChange={(event) => setEvery(Number(event.target.value))} className="h-9 w-full rounded-lg border border-input bg-transparent px-2 text-sm">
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
            <p className="text-xs text-muted-foreground">{choices[every]?.label}: each run is a model call on {payer}.</p>
          </> : <p className="text-xs text-muted-foreground">Nothing runs until it has a task. Add one here, or from the fellow&apos;s menu later.</p>}
          {error ? <p role="alert" className="text-xs text-destructive">{error}</p> : null}
          <DialogFooter><Button type="submit" variant="accent" disabled={busy || !name.trim() || !brief.trim()}>Create</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>

    <Dialog open={editing !== null} onOpenChange={(next) => { if (!next) { setEditing(null); setError(""); } }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Edit fellow</DialogTitle>
          <DialogDescription>Changes apply from its next run.</DialogDescription>
        </DialogHeader>
        {editing ? <form onSubmit={saveEdit} className="space-y-3">
          <div className="space-y-1.5">
            <span className="text-xs font-medium text-muted-foreground">Icon</span>
            <FellowIconPicker value={editIcon} onChange={setEditIcon} />
          </div>
          <Input autoFocus aria-label="Name" placeholder="Name" maxLength={60} value={editName} onChange={(event) => setEditName(event.target.value)} />
          <textarea aria-label="About it" placeholder="Who is it and how does it work?" maxLength={4000} rows={3} value={editBrief} onChange={(event) => setEditBrief(event.target.value)} className="w-full rounded-lg border border-input bg-transparent px-3 py-2 text-sm" />
          <label className="block space-y-1">
            <span className="text-xs font-medium text-muted-foreground">Runs a day</span>
            <Input aria-label="Runs a day" type="number" min={1} max={500} value={editMax} onChange={(event) => setEditMax(event.target.value)} className="mt-1" />
          </label>
          <div className="space-y-2">
            <p className="text-xs font-medium text-muted-foreground">Tasks</p>
            {editing.tasks.length ? <ScrollArea className="max-h-44 rounded-lg border border-border">
              <ul className="space-y-1 p-2">{editing.tasks.map((item) => <li key={item.id} className="flex items-start gap-2 rounded-md px-1 py-1.5">
                <div className="min-w-0 flex-1">
                  <p className="line-clamp-2 text-xs">{item.brief}</p>
                  <p className="text-[11px] text-muted-foreground">{sessionModeLabel(item.sessionMode)}{item.mayAct ? " · acts without asking" : ""} · {item.enabled ? (item.nextRunAt ? nextRun(item.nextRunAt) : "Scheduled") : (item.pausedReason ?? "Stopped")}</p>
                </div>
                {item.enabled ? <Button type="button" variant="ghost" size="xs" disabled={busy} onClick={() => void stopTask(item.id)}>Stop</Button> : null}
              </li>)}</ul>
            </ScrollArea> : <p className="text-xs text-muted-foreground">No tasks yet. Add one from the fellow’s menu.</p>}
          </div>
          {error ? <p role="alert" className="text-xs text-destructive">{error}</p> : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => { setEditing(null); setError(""); }}>Cancel</Button>
            <Button type="submit" variant="accent" disabled={busy || !editName.trim() || !editBrief.trim()}>Save</Button>
          </DialogFooter>
        </form> : null}
      </DialogContent>
    </Dialog>

    <Dialog open={taskFellow !== null} onOpenChange={(next) => { if (!next) { setTaskFellow(null); setError(""); } }}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>Add a task</DialogTitle>
          <DialogDescription>Each run is a model call on {payer}.</DialogDescription>
        </DialogHeader>
        {taskFellow ? <form onSubmit={saveTask} className="space-y-3">
          <textarea autoFocus aria-label="Task" placeholder="What should it do each run?" maxLength={4000} rows={3} value={taskBrief} onChange={(event) => setTaskBrief(event.target.value)} className="w-full rounded-lg border border-input bg-transparent px-3 py-2 text-sm" />
          <select aria-label="How often" value={taskEvery} onChange={(event) => setTaskEvery(Number(event.target.value))} className="h-9 w-full rounded-lg border border-input bg-transparent px-2 text-sm">
            {choices.map((item, index) => <option key={item.label} value={index}>{item.label}</option>)}
          </select>
          <label className="block space-y-1">
            <span className="text-xs font-medium text-muted-foreground">Session</span>
            <select aria-label="Session mode" value={addTaskMode} onChange={(event) => setAddTaskMode(event.target.value as TaskSessionMode)} className="h-9 w-full rounded-lg border border-input bg-transparent px-2 text-sm">
              {SESSION_MODES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
            </select>
            <span className="block text-xs text-muted-foreground">{SESSION_MODES.find((item) => item.value === addTaskMode)?.hint}</span>
          </label>
          {team ? null : <MayAct value={mayAct} onChange={setMayAct} />}
          <p className="text-xs text-muted-foreground">{choices[taskEvery]?.label}: each run is a model call on {payer}.</p>
          {error ? <p role="alert" className="text-xs text-destructive">{error}</p> : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => { setTaskFellow(null); setError(""); }}>Cancel</Button>
            <Button type="submit" variant="accent" disabled={busy || !taskBrief.trim()}>Add task</Button>
          </DialogFooter>
        </form> : null}
      </DialogContent>
    </Dialog>

    <Dialog open={deleting !== null} onOpenChange={(next) => { if (!next) { setDeleting(null); setError(""); } }}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>Retire this fellow?</DialogTitle>
          <DialogDescription>“{deleting?.name}” stops its tasks and leaves the active Fellows list. Its tasks, channel history and Brain record are kept.</DialogDescription>
        </DialogHeader>
        {error ? <p role="alert" className="text-xs text-destructive">{error}</p> : null}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => { setDeleting(null); setError(""); }}>Cancel</Button>
          <Button type="button" variant="destructive" disabled={busy} onClick={() => void confirmDelete()}>{busy ? "Retiring…" : "Retire fellow"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </section>;
}
