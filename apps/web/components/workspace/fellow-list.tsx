"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Plus } from "lucide-react";

import { Button } from "@tara/ui/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@tara/ui/ui/dialog";
import { Input } from "@tara/ui/ui/input";
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "@tara/ui/ui/sidebar";
import { UserAvatar } from "@tara/ui/ui/user-avatar";
import { EVERY, fellowsClient, type Fellow } from "@/lib/fellows/client";

/** Fellows like a messenger's contacts, above the sessions: a picture, a name, when it next runs, and a create button. */
export function FellowList({ activeId, onNavigate }: { activeId?: string; onNavigate: () => void }) {
  const [fellows, setFellows] = useState<Fellow[]>([]);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [brief, setBrief] = useState("");
  const [task, setTask] = useState("");
  const [every, setEvery] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => { fellowsClient.list().then(setFellows, () => undefined); }, []);
  useEffect(() => { load(); }, [load]);

  const create = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await fellowsClient.create(name, brief, task.trim() ? { brief: task, rule: EVERY[every].rule } : null, Intl.DateTimeFormat().resolvedOptions().timeZone);
      setOpen(false);
      setName("");
      setBrief("");
      setTask("");
      load();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not make the fellow");
    } finally {
      setBusy(false);
    }
  };

  return <section aria-label="Fellows" className="pb-2">
    <div className="flex items-center justify-between px-2 pb-1 pt-0.5">
      <h2 className="text-xs font-medium text-muted-foreground">Fellows</h2>
      <Button type="button" variant="ghost" size="icon-sm" className="size-7" aria-label="Create a fellow" title="Create a fellow" onClick={() => setOpen(true)}><Plus className="size-4" /></Button>
    </div>
    <SidebarMenu>{fellows.map((fellow) => <SidebarMenuItem key={fellow.id} data-active={activeId === fellow.id} className="rounded-lg hover:bg-sidebar-accent/60 data-[active=true]:bg-sidebar-accent">
      <SidebarMenuButton className="h-12 gap-2.5 rounded-lg px-2" render={<Link href={`/chat/${fellow.id}`} onClick={onNavigate} aria-current={activeId === fellow.id ? "page" : undefined} />}>
        <UserAvatar name={fellow.name} className="size-8 text-sm" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">{fellow.name}</span>
          <span className="block truncate text-xs text-muted-foreground">{fellow.enabled ? (fellow.nextRunAt ? `Next ${new Date(fellow.nextRunAt).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" })}` : "Done") : (fellow.pausedReason ?? "Paused")}</span>
        </span>
      </SidebarMenuButton>
    </SidebarMenuItem>)}</SidebarMenu>
    {fellows.length === 0 ? <p className="px-2 pb-1 text-xs leading-5 text-muted-foreground">Make a fellow that works for you on a schedule.</p> : null}

    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-w-sm">
        <DialogHeader><DialogTitle>Create a fellow</DialogTitle></DialogHeader>
        <form onSubmit={create} className="space-y-3">
          <Input autoFocus aria-label="Name" placeholder="Name" maxLength={60} value={name} onChange={(event) => setName(event.target.value)} />
          <textarea aria-label="About it" placeholder="Who is it and how does it work?" maxLength={4000} rows={3} value={brief} onChange={(event) => setBrief(event.target.value)} className="w-full rounded-lg border border-input bg-transparent px-3 py-2 text-sm" />
          <textarea aria-label="A first task" placeholder="A first task (optional). It can do many, each on its own schedule; ask it in its chat." maxLength={4000} rows={3} value={task} onChange={(event) => setTask(event.target.value)} className="w-full rounded-lg border border-input bg-transparent px-3 py-2 text-sm" />
          {task.trim() ? <>
            <select aria-label="How often" value={every} onChange={(event) => setEvery(Number(event.target.value))} className="h-9 w-full rounded-lg border border-input bg-transparent px-2 text-sm">
              {EVERY.map((item, index) => <option key={item.label} value={index}>{item.label}</option>)}
            </select>
            <p className="text-xs text-muted-foreground">{EVERY[every].label}: each run is a model call on your credit.</p>
          </> : <p className="text-xs text-muted-foreground">Tasks and their schedules are given in its chat or added here later; nothing runs until it has one.</p>}
          {error ? <p role="alert" className="text-xs text-destructive">{error}</p> : null}
          <DialogFooter><Button type="submit" variant="accent" disabled={busy || !name.trim() || !brief.trim()}>Create</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  </section>;
}
