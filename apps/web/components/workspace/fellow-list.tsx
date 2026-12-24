"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Archive, EllipsisVertical, ListPlus, Pause, Pencil, Play, Plus } from "lucide-react";

import { Button } from "@tara/ui/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@tara/ui/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@tara/ui/ui/dropdown-menu";
import { Input } from "@tara/ui/ui/input";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "@tara/ui/ui/sidebar";
import { DEFAULT_FELLOW_ICON, FellowIcon, FellowIconPicker } from "@/components/workspace/fellow-icon";
import { EVERY, SESSION_MODES, fellowsClient, sessionModeLabel, type Fellow, type TaskSessionMode } from "@/lib/fellows/client";
import { newFellowRun, playFellowChime } from "@/lib/fellow-sound";
import { usePings } from "@/lib/live";

const message = (failure: unknown, fallback: string) => (failure instanceof Error ? failure.message : fallback);
const nextRun = (value: string | null) => (value ? `Next ${new Date(value).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" })}` : "Done");

/** Fellows like a messenger's contacts, above the sessions: a picture, a name, when it next runs, and controls. */
export function FellowList({ activeId, onNavigate, onDeleted }: { activeId?: string; onNavigate: () => void; onDeleted: (id: string) => void }) {
  const pings = usePings();
  const [fellows, setFellows] = useState<Fellow[]>([]);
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
  const [addTaskMode, setAddTaskMode] = useState<TaskSessionMode>("fresh");
  const [deleting, setDeleting] = useState<Fellow | null>(null);
  const [error, setError] = useState("");
  const [loadProblem, setLoadProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const seenRuns = useRef<Map<string, number> | null>(null);

  const remember = useCallback((list: Fellow[]) => {
    if (newFellowRun(seenRuns.current, list)) playFellowChime();
    seenRuns.current = new Map(list.map((fellow) => [fellow.id, fellow.runs]));
  }, []);

  const reload = useCallback(async () => {
    const list = await fellowsClient.list();
    remember(list);
    setFellows(list);
    setLoadProblem("");
    return list;
  }, [remember]);

  useEffect(() => {
    let stale = false;
    const read = () => fellowsClient.list().then(
      (list) => { if (!stale) { remember(list); setFellows(list); setLoadProblem(""); } },
      (failure) => { if (!stale) setLoadProblem(message(failure, "Could not load fellows")); },
    );
    void read();
    const onFocus = () => { void read(); };
    window.addEventListener("focus", onFocus);
    return () => { stale = true; window.removeEventListener("focus", onFocus); };
  }, [pings, remember]);

  const create = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await fellowsClient.create(name, brief, icon, task.trim() ? { brief: task, rule: EVERY[every].rule, sessionMode: taskMode } : null, Intl.DateTimeFormat().resolvedOptions().timeZone);
      setOpen(false);
      setName("");
      setBrief("");
      setIcon(DEFAULT_FELLOW_ICON);
      setTask("");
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
      await fellowsClient.update(editing.id, { name: editName, brief: editBrief, icon: editIcon, maxPerDay });
      setEditing(null);
      void reload();
    } catch (failure) {
      setError(message(failure, "Could not save the fellow"));
    } finally {
      setBusy(false);
    }
  };

  const togglePause = async (fellow: Fellow) => {
    setBusy(true);
    setError("");
    try {
      if (fellow.enabled) await fellowsClient.pause(fellow.id);
      else await fellowsClient.resume(fellow.id);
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
      await fellowsClient.addTask(taskFellow.id, taskBrief, EVERY[taskEvery].rule, Intl.DateTimeFormat().resolvedOptions().timeZone, addTaskMode);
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
      await fellowsClient.stopTask(taskId);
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
      await fellowsClient.remove(deleting.id);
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

  const subtitle = (fellow: Fellow) => {
    if (fellow.tasks.length === 0) return "No tasks";
    if (!fellow.enabled) return fellow.pausedReason ?? "Paused";
    return fellow.nextRunAt ? nextRun(fellow.nextRunAt) : "Done";
  };

  return <section aria-label="Fellows" className="pb-2">
    <div className="flex items-center justify-between px-2 pb-1.5 pt-0.5">
      <h2 className="text-sm font-semibold text-foreground">Fellows</h2>
      <Button type="button" variant="accent" size="sm" className="h-8 gap-1 rounded-full px-2.5 text-xs shadow-sm" title="Create a fellow" onClick={() => { setError(""); setOpen(true); }}><Plus className="size-4" strokeWidth={2.5} aria-hidden="true" /><span>New<span className="sr-only"> fellow</span></span></Button>
    </div>
    {loadProblem ? <p role="alert" className="px-2 pb-1 text-xs text-destructive">{loadProblem}</p> : null}
    <SidebarMenu>{fellows.map((fellow) => <SidebarMenuItem key={fellow.id} data-active={activeId === fellow.id} className="group/row flex items-center rounded-lg hover:bg-sidebar-accent/60 data-[active=true]:bg-sidebar-accent">
      <SidebarMenuButton className="h-12 min-w-0 flex-1 gap-2.5 rounded-lg bg-transparent px-2 hover:bg-transparent active:bg-transparent" render={<Link href={`/fellows/${fellow.id}`} onClick={onNavigate} aria-current={activeId === fellow.id ? "page" : undefined} />}>
        <FellowIcon icon={fellow.icon} className="size-9" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">{fellow.name}</span>
          <span className="block truncate text-xs text-muted-foreground">{subtitle(fellow)}</span>
        </span>
      </SidebarMenuButton>
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button type="button" variant="ghost" size="icon-sm" className={`mr-0.5 size-9 shrink-0 text-muted-foreground hover:bg-sidebar-accent sm:size-7 ${activeId === fellow.id ? "" : "[@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover/row:opacity-100 [@media(hover:hover)]:group-focus-within/row:opacity-100"}`} aria-label={`Actions for ${fellow.name}`} title="Fellow actions" />}>
          <EllipsisVertical className="size-4" aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onClick={() => startEdit(fellow)}><Pencil aria-hidden="true" /> Edit fellow</DropdownMenuItem>
          <DropdownMenuItem onClick={() => startTask(fellow)}><ListPlus aria-hidden="true" /> Add task</DropdownMenuItem>
          <DropdownMenuItem disabled={busy} onClick={() => void togglePause(fellow)}>{fellow.enabled ? <><Pause aria-hidden="true" /> Pause</> : <><Play aria-hidden="true" /> Resume</>}</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => { setError(""); setDeleting(fellow); }}><Archive aria-hidden="true" /> Retire fellow</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </SidebarMenuItem>)}</SidebarMenu>
    {fellows.length === 0 ? <p className="px-2 pb-1 text-xs leading-5 text-muted-foreground">Make a fellow that works for you on a schedule.</p> : null}

    <Dialog open={open} onOpenChange={(next) => { setOpen(next); if (!next) setError(""); }}>
      <DialogContent className="max-w-sm">
        <DialogHeader><DialogTitle>Create a fellow</DialogTitle></DialogHeader>
        <form onSubmit={create} className="space-y-3">
          <div className="space-y-1.5">
            <span className="text-xs font-medium text-muted-foreground">Icon</span>
            <FellowIconPicker value={icon} onChange={setIcon} />
          </div>
          <Input autoFocus aria-label="Name" placeholder="Name" maxLength={60} value={name} onChange={(event) => setName(event.target.value)} />
          <textarea aria-label="About it" placeholder="Who is it and how does it work?" maxLength={4000} rows={3} value={brief} onChange={(event) => setBrief(event.target.value)} className="w-full rounded-lg border border-input bg-transparent px-3 py-2 text-sm" />
          <textarea aria-label="A first task" placeholder="A first task (optional). It can do many, each on its own schedule; add more from its menu." maxLength={4000} rows={3} value={task} onChange={(event) => setTask(event.target.value)} className="w-full rounded-lg border border-input bg-transparent px-3 py-2 text-sm" />
          {task.trim() ? <>
            <select aria-label="How often" value={every} onChange={(event) => setEvery(Number(event.target.value))} className="h-9 w-full rounded-lg border border-input bg-transparent px-2 text-sm">
              {EVERY.map((item, index) => <option key={item.label} value={index}>{item.label}</option>)}
            </select>
            <label className="block space-y-1">
              <span className="text-xs font-medium text-muted-foreground">Session</span>
              <select aria-label="Session mode" value={taskMode} onChange={(event) => setTaskMode(event.target.value as TaskSessionMode)} className="h-9 w-full rounded-lg border border-input bg-transparent px-2 text-sm">
                {SESSION_MODES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
              </select>
              <span className="block text-xs text-muted-foreground">{SESSION_MODES.find((item) => item.value === taskMode)?.hint}</span>
            </label>
            <p className="text-xs text-muted-foreground">{EVERY[every].label}: each run is a model call on your credit.</p>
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
                  <p className="text-[11px] text-muted-foreground">{sessionModeLabel(item.sessionMode)} · {item.enabled ? (item.nextRunAt ? nextRun(item.nextRunAt) : "Scheduled") : (item.pausedReason ?? "Stopped")}</p>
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
          <DialogDescription>Each run is a model call on your credit.</DialogDescription>
        </DialogHeader>
        {taskFellow ? <form onSubmit={saveTask} className="space-y-3">
          <textarea autoFocus aria-label="Task" placeholder="What should it do each run?" maxLength={4000} rows={3} value={taskBrief} onChange={(event) => setTaskBrief(event.target.value)} className="w-full rounded-lg border border-input bg-transparent px-3 py-2 text-sm" />
          <select aria-label="How often" value={taskEvery} onChange={(event) => setTaskEvery(Number(event.target.value))} className="h-9 w-full rounded-lg border border-input bg-transparent px-2 text-sm">
            {EVERY.map((item, index) => <option key={item.label} value={index}>{item.label}</option>)}
          </select>
          <label className="block space-y-1">
            <span className="text-xs font-medium text-muted-foreground">Session</span>
            <select aria-label="Session mode" value={addTaskMode} onChange={(event) => setAddTaskMode(event.target.value as TaskSessionMode)} className="h-9 w-full rounded-lg border border-input bg-transparent px-2 text-sm">
              {SESSION_MODES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
            </select>
            <span className="block text-xs text-muted-foreground">{SESSION_MODES.find((item) => item.value === addTaskMode)?.hint}</span>
          </label>
          <p className="text-xs text-muted-foreground">{EVERY[taskEvery].label}: each run is a model call on your credit.</p>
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
