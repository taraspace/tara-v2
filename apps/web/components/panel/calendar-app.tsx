"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Archive, ArchiveRestore, ArrowLeft, CalendarClock, CalendarPlus, CalendarX, ChevronLeft, ChevronRight, ListTodo, Pencil, RefreshCw, Sparkles } from "lucide-react";

import { BookingSettings } from "@/components/booking/booking-settings";
import { AppBar } from "@/components/panel/app-bar";
import { useAct } from "@/components/panel/use-act";
import { Button } from "@tara/ui/ui/button";
import { Input } from "@tara/ui/ui/input";
import { Label } from "@tara/ui/ui/label";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { Textarea } from "@tara/ui/ui/textarea";
import { errorText } from "@/lib/api";
import { dayLabel, localZone, timeLabel } from "@/lib/booking-time";
import { calendarClient, handles, type Item, type Proposal, type Task } from "@/lib/calendar/client";
import { atLocal, byDay, dayKey, defaultStart, fromDayKey, monthGrid, timeValue } from "@/lib/calendar/grid";
import { usePings } from "@/lib/live";
import { usePanelStore } from "@/stores/panel-store";
import { useWorkspaceStore } from "@/stores/workspace-store";

type Page = { kind: "month" } | { kind: "event"; event?: Item } | { kind: "task"; task?: Task } | { kind: "archive" } | { kind: "booking" };

/** Calendar in Orbit: the month, what is on a day, invitations and your own tasks. */
export function CalendarApp({ bar }: { bar: HTMLElement | null }) {
  const viewer = useWorkspaceStore((state) => state.viewer.status);
  const pathname = usePathname();
  const [day, setDay] = useState(() => dayKey(new Date()));
  const [page, setPage] = useState<Page>({ kind: "month" });
  const back = () => setPage({ kind: "month" });

  if (viewer === "loading") return <p className="p-4 text-sm text-muted-foreground">Loading…</p>;
  if (viewer !== "user") return <p className="p-4 text-sm text-muted-foreground">
    <Link href={`/login?next=${encodeURIComponent(pathname)}`} className="text-foreground underline underline-offset-2">Sign in</Link> to see your calendar.
  </p>;
  if (page.kind === "event") return <EventForm event={page.event} day={day} onDone={back} />;
  if (page.kind === "task") return <TaskForm task={page.task} day={day} onDone={back} />;
  if (page.kind === "archive") return <Archived onBack={back} />;
  if (page.kind === "booking") return <ScrollArea className="h-full"><div className="space-y-3 p-3"><Back title="Booking page" onBack={back} /><BookingSettings /></div></ScrollArea>;
  return <Month day={day} onDay={setDay} onPage={setPage} bar={bar} />;
}

function Back({ title, onBack }: { title: string; onBack: () => void }) {
  return <div className="flex items-center gap-1">
    <Button type="button" size="icon-xs" variant="ghost" aria-label="Back to the calendar" onClick={onBack}><ArrowLeft aria-hidden="true" /></Button>
    <h3 className="min-w-0 truncate text-sm font-medium">{title}</h3>
  </div>;
}

const span = (item: { startsAt: string; endsAt: string }) => `${timeLabel(item.startsAt)} – ${timeLabel(item.endsAt)}`;
const WEEKDAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];

function Month({ day, onDay, onPage, bar }: { day: string; onDay: (day: string) => void; onPage: (page: Page) => void; bar: HTMLElement | null }) {
  const changed = usePanelStore((state) => state.changed);
  const looking = usePanelStore((state) => state.active === "calendar");
  const pings = usePings();
  const [month, setMonth] = useState(() => day.slice(0, 7));
  const [again, setAgain] = useState(0);
  const [loaded, setLoaded] = useState<{ month: string; at: number; items: Item[]; requests: Item[]; tasks: Task[] }>();
  const [loadProblem, setLoadProblem] = useState<string | null>(null);
  const [proposal, setProposal] = useState<Proposal & { day: string }>();
  const reload = () => setAgain((count) => count + 1);
  const { busy, problem, act } = useAct(reload);

  const anchor = fromDayKey(`${month}-01`);
  const grid = monthGrid(anchor);

  useEffect(() => {
    if (!looking) return;
    let stale = false;
    const days = monthGrid(fromDayKey(`${month}-01`));
    const from = days[0];
    const last = days[days.length - 1];
    const to = new Date(last.getFullYear(), last.getMonth(), last.getDate() + 1);
    Promise.all([calendarClient.feed(from, to), calendarClient.tasks(from, to)]).then(
      ([feed, tasks]) => { if (!stale) { setLoaded({ month, at: Date.now(), ...feed, tasks }); setLoadProblem(null); } },
      (failure) => { if (!stale) setLoadProblem(errorText(failure)); },
    );
    return () => { stale = true; };
  }, [month, changed, looking, again, pings]);

  const shown = loaded?.month === month ? loaded : undefined;
  const items = byDay(shown?.items.filter((item) => item.status !== "cancelled") ?? []);
  const planned = (shown?.tasks ?? []).flatMap((task) => (task.scheduledAt && task.endsAt ? [{ ...task, startsAt: task.scheduledAt, endsAt: task.endsAt }] : []));
  const blocks = byDay(planned);
  const onThisDay = byDay(shown?.items ?? []).get(day) ?? [];
  const open = shown?.tasks.filter((task) => task.status === "todo") ?? [];
  const done = shown?.tasks.filter((task) => task.status === "done" && task.doneAt && dayKey(new Date(task.doneAt)) === day) ?? [];
  const today = dayKey(new Date());

  const move = (by: number) => {
    const next = new Date(anchor.getFullYear(), anchor.getMonth() + by, 1);
    const first = dayKey(next);
    // The day under the grid follows the month shown: today if it is in it, else the 1st.
    select(first.slice(0, 7) === today.slice(0, 7) ? today : first);
  };
  const select = (next: string) => {
    onDay(next);
    setMonth(next.slice(0, 7));
    setProposal(undefined);
  };
  const plan = () => void act(async () => setProposal({ ...(await calendarClient.plan(day, localZone())), day }));
  const toggle = (task: Task) => void act(() => calendarClient.updateTask(task.id, { status: task.status === "done" ? "todo" : "done" }));

  const taskRow = (task: Task) => <li key={task.id} className="flex items-start gap-2 rounded-xl p-2 hover:bg-muted">
    <input type="checkbox" className="mt-1 accent-accent" aria-label={`${task.status === "done" ? "Open again" : "Finish"}: ${task.title}`} checked={task.status === "done"} disabled={busy} onChange={() => toggle(task)} />
    <button type="button" onClick={() => onPage({ kind: "task", task })} className="min-w-0 flex-1 rounded text-left outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <span className={`block truncate text-sm ${task.status === "done" ? "text-muted-foreground line-through" : "font-medium"}`}>{task.title}</span>
      <span className="block text-xs text-muted-foreground">
        {[task.scheduledAt ? `${dayLabel(task.scheduledAt)}, ${timeLabel(task.scheduledAt)}` : null, task.dueOn ? `Due ${task.dueOn}` : null, `${task.minutes} min`].filter(Boolean).join(" · ")}
      </span>
    </button>
  </li>;

  return <ScrollArea className="flex-1">
    <AppBar slot={bar} menu={[
      { label: "New task", icon: ListTodo, onSelect: () => onPage({ kind: "task" }) },
      { label: "Plan this day", icon: Sparkles, onSelect: plan, disabled: busy || day < today },
      { label: "Archived tasks", icon: Archive, onSelect: () => onPage({ kind: "archive" }), separated: true },
      { label: "Refresh", icon: RefreshCw, onSelect: reload },
    ]}>
      <Button type="button" size="xs" variant="accent" onClick={() => onPage({ kind: "event" })}><CalendarPlus aria-hidden="true" />Event</Button>
    </AppBar>
    <div className="mx-auto w-full max-w-md space-y-4 p-4">
      <div className="space-y-2">
        <div className="flex items-center gap-1">
          <h3 className="min-w-0 flex-1 truncate text-sm font-medium">{anchor.toLocaleDateString([], { month: "long", year: "numeric" })}</h3>
          <Button type="button" size="xs" variant="ghost" onClick={() => select(today)}>Today</Button>
          <Button type="button" size="icon-xs" variant="ghost" aria-label="Previous month" onClick={() => move(-1)}><ChevronLeft aria-hidden="true" /></Button>
          <Button type="button" size="icon-xs" variant="ghost" aria-label="Next month" onClick={() => move(1)}><ChevronRight aria-hidden="true" /></Button>
        </div>
        <div className="grid grid-cols-7 text-center">
          {WEEKDAYS.map((name) => <span key={name} className="pb-1 text-xs text-muted-foreground" aria-hidden="true">{name}</span>)}
          {grid.map((date) => {
            const key = dayKey(date);
            const count = (items.get(key)?.length ?? 0) + (blocks.get(key)?.length ?? 0);
            return <button key={key} type="button" onClick={() => select(key)} aria-pressed={key === day} aria-current={key === today ? "date" : undefined}
              aria-label={`${date.toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" })}${count ? `, ${count} planned` : ""}`}
              className={`mx-auto flex size-9 pointer-coarse:size-10 flex-col items-center justify-center rounded-lg text-sm tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring ${key === day ? "bg-foreground text-background" : `hover:bg-muted ${date.getMonth() === anchor.getMonth() ? "" : "text-muted-foreground/60"} ${key === today ? "font-bold" : ""}`}`}>
              {date.getDate()}
              <span className={`size-1 rounded-full ${count ? "bg-accent" : "bg-transparent"}`} />
            </button>;
          })}
        </div>
      </div>

      {loadProblem ?? problem ? <p role="alert" className="text-sm text-destructive">{loadProblem ?? problem}</p> : null}
      {!shown && !loadProblem ? <p className="text-sm text-muted-foreground">Loading…</p> : null}

      {shown?.requests.length ? <section className="space-y-2">
        <h4 className="text-sm font-medium">Invitations</h4>
        <ul className="space-y-2">
          {shown.requests.map((item) => <li key={item.id} className="space-y-2 rounded-xl border border-border bg-card p-3">
            <div>
              <p className="truncate text-sm font-medium">{item.title}</p>
              <p className="text-xs text-muted-foreground">{item.organizer} · {dayLabel(item.startsAt)}, {span(item)}</p>
            </div>
            <div className="flex gap-2">
              <Button type="button" size="xs" variant="accent" disabled={busy} onClick={() => void act(() => calendarClient.answer(item.id, "accept"))}>Accept</Button>
              <Button type="button" size="xs" variant="outline" disabled={busy} onClick={() => void act(() => calendarClient.answer(item.id, "decline"))}>Decline</Button>
            </div>
          </li>)}
        </ul>
      </section> : null}

      {shown ? <section className="space-y-2">
        <h4 className="text-sm font-medium">{fromDayKey(day).toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" })}</h4>
        {!onThisDay.length && !blocks.get(day)?.length ? <p className="text-sm text-muted-foreground">Nothing on this day.</p> : null}
        <ul className="space-y-2">
          {onThisDay.map((item) => <li key={item.id} className="space-y-1 rounded-xl border border-border bg-card p-3">
            <div className="flex items-start justify-between gap-2">
              <p className={`min-w-0 truncate text-sm font-medium ${item.status === "cancelled" ? "text-muted-foreground line-through" : ""}`}>{item.title}</p>
              {item.mine && item.source === "event" ? <div className="flex shrink-0 gap-1">
                {item.status === "cancelled"
                  ? <Button type="button" size="xs" variant="outline" disabled={busy} onClick={() => void act(() => calendarClient.answer(item.id, "restore"))}>Restore</Button>
                  : <>
                    <Button type="button" size="icon-xs" variant="ghost" aria-label={`Edit ${item.title}`} onClick={() => onPage({ kind: "event", event: item })}><Pencil aria-hidden="true" /></Button>
                    <Button type="button" size="icon-xs" variant="ghost" aria-label={`Cancel ${item.title}`} title="Cancel event" disabled={busy} onClick={() => void act(() => calendarClient.answer(item.id, "cancel"))}><CalendarX aria-hidden="true" /></Button>
                  </>}
              </div> : null}
            </div>
            <p className="text-xs text-muted-foreground">{span(item)}{item.mine ? "" : ` · ${item.source === "booking" ? "Booking with" : "From"} ${item.organizer}`}{item.status === "cancelled" ? " · Cancelled" : ""}</p>
            {item.notes ? <p className="text-xs break-words whitespace-pre-wrap text-muted-foreground">{item.notes}</p> : null}
            {item.guests.length ? <p className="text-xs text-muted-foreground">{item.guests.map((guest) => `${guest.name} (${guest.response})`).join(", ")}</p> : null}
            {!item.mine && item.response && item.response !== "pending" && item.status === "confirmed" && Date.parse(item.endsAt) > shown.at
              ? <Button type="button" size="xs" variant="ghost" disabled={busy} onClick={() => void act(() => calendarClient.answer(item.id, item.response === "accepted" ? "decline" : "accept"))}>{item.response === "accepted" ? "Decline instead" : "Accept instead"}</Button>
              : null}
          </li>)}
          {(blocks.get(day) ?? []).map((task) => <li key={task.id} className="rounded-xl border border-dashed border-border p-3">
            <p className={`truncate text-sm ${task.status === "done" ? "text-muted-foreground line-through" : "font-medium"}`}>{task.title}</p>
            <p className="text-xs text-muted-foreground">Task · {span(task)}</p>
          </li>)}
        </ul>
      </section> : null}

      {proposal?.day === day ? <section className="space-y-2 rounded-xl border border-accent/40 bg-accent/5 p-3">
        <h4 className="text-sm font-medium">Proposed plan</h4>
        {proposal.proposal.length ? <ul className="space-y-1">
          {proposal.proposal.map((block) => <li key={block.taskId} className="flex justify-between gap-2 text-sm">
            <span className="min-w-0 truncate">{block.title}</span>
            <span className="shrink-0 text-xs text-muted-foreground">{span(block)}</span>
          </li>)}
        </ul> : <p className="text-sm text-muted-foreground">Nothing to place. Tasks due by this day that have no time are planned here.</p>}
        {proposal.notPlaced.length ? <p className="text-xs text-muted-foreground">No room for: {proposal.notPlaced.map((task) => task.title).join(", ")}</p> : null}
        <div className="flex gap-2">
          {proposal.proposal.length ? <Button type="button" size="xs" variant="accent" disabled={busy} onClick={() => void act(async () => { await calendarClient.schedule(proposal.proposal); setProposal(undefined); })}>Save plan</Button> : null}
          <Button type="button" size="xs" variant="ghost" onClick={() => setProposal(undefined)}>Dismiss</Button>
        </div>
      </section> : null}

      {shown ? <section className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h4 className="text-sm font-medium">Tasks</h4>
          <Button type="button" size="xs" variant="ghost" onClick={() => onPage({ kind: "task" })}>Add task</Button>
        </div>
        {!open.length && !done.length ? <p className="text-sm text-muted-foreground">No open tasks.</p> : null}
        <ul>{[...open, ...done].map(taskRow)}</ul>
      </section> : null}

      <Button size="xs" variant="outline" onClick={() => onPage({ kind: "booking" })}><CalendarClock aria-hidden="true" />Booking page</Button>
    </div>
  </ScrollArea>;
}

function EventForm({ event, day, onDone }: { event?: Item; day: string; onDone: () => void }) {
  const start = event ? new Date(event.startsAt) : null;
  const guestsBefore = event?.guests.flatMap((guest) => (guest.handle ? [guest.handle] : [])).join(", ") ?? "";
  const [title, setTitle] = useState(event?.title ?? "");
  const [date, setDate] = useState(start ? dayKey(start) : day);
  const [time, setTime] = useState(() => (start ? timeValue(start) : defaultStart(day)));
  const [minutes, setMinutes] = useState(String(event ? Math.round((Date.parse(event.endsAt) - Date.parse(event.startsAt)) / 60_000) : 30));
  const [guests, setGuests] = useState(guestsBefore);
  const [notes, setNotes] = useState(event?.notes ?? "");
  const { busy, problem, act } = useAct(onDone);
  /** The same until the fields change or the save worked. */
  const key = useRef<string | null>(null);
  const changed = () => { key.current = null; };
  const at = atLocal(date, time);

  const save = (submit: FormEvent) => {
    submit.preventDefault();
    if (busy || !title.trim() || !at) return;
    const fields = { title: title.trim(), startsAt: at.toISOString(), minutes: Number(minutes), notes: notes.trim() };
    void act(() => {
      if (event) return calendarClient.updateEvent(event.id, { ...fields, ...(guests === guestsBefore ? {} : { guests: handles(guests) }) });
      key.current ??= crypto.randomUUID();
      return calendarClient.createEvent({ ...fields, guests: handles(guests) }, key.current);
    });
  };

  return <ScrollArea className="flex-1">
    <form onSubmit={save} onChange={changed} className="mx-auto w-full max-w-md space-y-3 p-4">
      <Back title={event ? "Edit event" : "New event"} onBack={onDone} />
      <Input aria-label="Title" placeholder="Title" maxLength={120} required autoFocus value={title} onChange={(change) => setTitle(change.target.value)} />
      <div className="grid grid-cols-2 gap-2">
        <Input aria-label="Day" type="date" required value={date} onChange={(change) => setDate(change.target.value)} />
        <Input aria-label="Start time" type="time" required value={time} onChange={(change) => setTime(change.target.value)} />
      </div>
      <div className="space-y-1">
        <Label htmlFor="event-minutes">Minutes</Label>
        <Input id="event-minutes" type="number" min={5} max={720} required value={minutes} onChange={(change) => setMinutes(change.target.value)} />
      </div>
      <div className="space-y-1">
        <Label htmlFor="event-guests">Invite by handle</Label>
        <Input id="event-guests" placeholder="@alice, @bob" value={guests} onChange={(change) => setGuests(change.target.value)} />
      </div>
      <Textarea aria-label="Notes" placeholder="Notes" maxLength={2000} rows={3} value={notes} onChange={(change) => setNotes(change.target.value)} />
      {event?.guests.length ? <p className="text-xs text-muted-foreground">A new time asks every guest again.</p> : null}
      {problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : null}
      <Button type="submit" size="sm" variant="accent" disabled={busy || !title.trim() || !at}>{busy ? "Saving…" : "Save"}</Button>
    </form>
  </ScrollArea>;
}

function TaskForm({ task, day, onDone }: { task?: Task; day: string; onDone: () => void }) {
  const start = task?.scheduledAt ? new Date(task.scheduledAt) : null;
  const [title, setTitle] = useState(task?.title ?? "");
  const [due, setDue] = useState(task?.dueOn ?? "");
  const [date, setDate] = useState(start ? dayKey(start) : "");
  const [time, setTime] = useState(start ? timeValue(start) : "");
  const [minutes, setMinutes] = useState(String(task?.minutes ?? 30));
  const [notes, setNotes] = useState(task?.notes ?? "");
  const { busy, problem, act } = useAct(onDone);
  const key = useRef<string | null>(null);
  const changed = () => { key.current = null; };
  // A day alone, or a time alone, uses the day looked at and the usual start.
  const at = date || time ? atLocal(date || day, time || defaultStart(date || day)) : null;

  const save = (submit: FormEvent) => {
    submit.preventDefault();
    if (busy || !title.trim()) return;
    const fields = { title: title.trim(), notes: notes.trim(), dueOn: due, scheduledAt: at?.toISOString() ?? "", minutes: Number(minutes) };
    void act(() => {
      if (task) return calendarClient.updateTask(task.id, fields);
      key.current ??= crypto.randomUUID();
      return calendarClient.addTask(fields, key.current);
    });
  };

  return <ScrollArea className="flex-1">
    <form onSubmit={save} onChange={changed} className="mx-auto w-full max-w-md space-y-3 p-4">
      <Back title={task ? "Edit task" : "New task"} onBack={onDone} />
      <Input aria-label="Task" placeholder="What needs doing" maxLength={200} required autoFocus value={title} onChange={(change) => setTitle(change.target.value)} />
      <div className="space-y-1">
        <Label htmlFor="task-due">Due (optional)</Label>
        <Input id="task-due" type="date" value={due} onChange={(change) => setDue(change.target.value)} />
      </div>
      <div className="space-y-1">
        <p className="text-sm font-medium">On the calendar (optional)</p>
        <div className="grid grid-cols-2 gap-2">
          <Input aria-label="Planned day" type="date" value={date} onChange={(change) => setDate(change.target.value)} />
          <Input aria-label="Planned time" type="time" value={time} onChange={(change) => setTime(change.target.value)} />
        </div>
      </div>
      <div className="space-y-1">
        <Label htmlFor="task-minutes">Minutes</Label>
        <Input id="task-minutes" type="number" min={5} max={480} required value={minutes} onChange={(change) => setMinutes(change.target.value)} />
      </div>
      <Textarea aria-label="Notes" placeholder="Notes" maxLength={2000} rows={3} value={notes} onChange={(change) => setNotes(change.target.value)} />
      {problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : null}
      <div className="flex gap-2">
        <Button type="submit" size="sm" variant="accent" disabled={busy || !title.trim()}>{busy ? "Saving…" : "Save"}</Button>
        {task && task.status !== "archived" ? <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => void act(() => calendarClient.updateTask(task.id, { status: "archived" }))}><Archive aria-hidden="true" />Archive</Button> : null}
      </div>
    </form>
  </ScrollArea>;
}

function Archived({ onBack }: { onBack: () => void }) {
  const [tasks, setTasks] = useState<Task[]>();
  const [again, setAgain] = useState(0);
  const [loadProblem, setLoadProblem] = useState<string | null>(null);
  const { busy, problem, act } = useAct(() => setAgain((count) => count + 1));

  useEffect(() => {
    let stale = false;
    calendarClient.archived().then(
      (archived) => { if (!stale) setTasks(archived); },
      (failure) => { if (!stale) setLoadProblem(errorText(failure)); },
    );
    return () => { stale = true; };
  }, [again]);

  return <ScrollArea className="flex-1">
    <div className="mx-auto w-full max-w-md space-y-3 p-4">
      <Back title="Archived tasks" onBack={onBack} />
      {loadProblem ?? problem ? <p role="alert" className="text-sm text-destructive">{loadProblem ?? problem}</p> : null}
      {!tasks && !loadProblem ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
      {tasks?.length === 0 ? <p className="text-sm text-muted-foreground">Nothing is archived.</p> : null}
      <ul className="space-y-1">
        {tasks?.map((task) => <li key={task.id} className="flex items-center justify-between gap-2 text-sm">
          <span className="min-w-0 truncate">{task.title}</span>
          <Button type="button" size="xs" variant="outline" disabled={busy} onClick={() => void act(() => calendarClient.updateTask(task.id, { status: "todo" }))}><ArchiveRestore aria-hidden="true" />Restore</Button>
        </li>)}
      </ul>
    </div>
  </ScrollArea>;
}
