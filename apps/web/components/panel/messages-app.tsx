"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { Archive, ArchiveRestore, ArrowLeft, Ban, Bell, BellOff, Flag, PenLine, RefreshCw, UserRound, X } from "lucide-react";

import { AppBar } from "@/components/panel/app-bar";
import { Button } from "@tara/ui/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@tara/ui/ui/dialog";
import { Input } from "@tara/ui/ui/input";
import { Label } from "@tara/ui/ui/label";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { Textarea } from "@tara/ui/ui/textarea";
import { errorText } from "@/lib/api";
import { usePings } from "@/lib/live";
import { messagesClient, when, type Act, type Conversation, type Folder, type Listed, type Message, type Profile, type Thread } from "@/lib/messages/client";
import { usePanelStore } from "@/stores/panel-store";
import { useWorkspaceStore } from "@/stores/workspace-store";

type Page = "list" | "new" | "profile";

/** Messages in Orbit: conversations with other members, and what they can see of you. */
export function MessagesApp({ bar }: { bar: HTMLElement | null }) {
  const open = usePanelStore((state) => state.thread);
  const setThread = usePanelStore((state) => state.setThread);
  const viewer = useWorkspaceStore((state) => state.viewer.status);
  const pathname = usePathname();
  const [page, setPage] = useState<Page>("list");
  const pings = usePings();

  if (viewer === "loading") return <p className="p-4 text-sm text-muted-foreground">Loading…</p>;
  if (viewer !== "user") return <p className="p-4 text-sm text-muted-foreground">
    <Link href={`/login?next=${encodeURIComponent(pathname)}`} className="text-foreground underline underline-offset-2">Sign in</Link> to read and send messages.
  </p>;
  if (open) return <ThreadView key={open} id={open} pings={pings} bar={bar} onBack={() => setThread(null)} />;
  if (page === "new") return <Compose onBack={() => setPage("list")} onSent={(id) => { setPage("list"); setThread(id); }} />;
  if (page === "profile") return <ProfileView onBack={() => setPage("list")} />;
  return <ThreadList pings={pings} bar={bar} onPage={setPage} onOpen={setThread} />;
}

function Back({ title, onBack }: { title: string; onBack: () => void }) {
  return <div className="flex items-center gap-1">
    <Button type="button" size="icon-xs" variant="ghost" aria-label="Back to messages" onClick={onBack}><ArrowLeft aria-hidden="true" /></Button>
    <h3 className="min-w-0 truncate text-sm font-medium">{title}</h3>
  </div>;
}

const FOLDERS: readonly (readonly [Folder, string])[] = [["inbox", "Inbox"], ["requests", "Requests"], ["archived", "Archived"]];
const EMPTY: Record<Folder, string> = { inbox: "No messages yet.", requests: "No requests.", archived: "Nothing is archived." };

function ThreadList({ pings, bar, onPage, onOpen }: { pings: number; bar: HTMLElement | null; onPage: (page: Page) => void; onOpen: (id: string) => void }) {
  const changed = usePanelStore((state) => state.changed);
  const looking = usePanelStore((state) => state.active === "messages");
  const [folder, setFolder] = useState<Folder>("inbox");
  const [again, setAgain] = useState(0);
  const [loaded, setLoaded] = useState<{ folder: Folder; threads: Thread[]; unread: { inbox: number; requests: number } }>();
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    if (!looking) return;
    let stale = false;
    messagesClient.list(folder).then(
      (inbox) => { if (!stale) { setLoaded({ folder, ...inbox }); setProblem(null); } },
      (failure) => { if (!stale) setProblem(errorText(failure)); },
    );
    return () => { stale = true; };
  }, [folder, changed, looking, again, pings]);

  const threads = loaded?.folder === folder ? loaded.threads : undefined;

  return <ScrollArea className="flex-1">
    <AppBar slot={bar} menu={[
      { label: "Refresh", icon: RefreshCw, onSelect: () => setAgain((count) => count + 1) },
      { label: "Your profile and blocks", icon: UserRound, onSelect: () => onPage("profile") },
    ]}>
      <Button type="button" size="xs" variant="accent" onClick={() => onPage("new")}><PenLine aria-hidden="true" />New</Button>
    </AppBar>
    <div className="mx-auto w-full max-w-md space-y-3 p-4">
      <div role="group" aria-label="Which messages" className="flex gap-1">
        {FOLDERS.map(([id, label]) => {
          const count = id === "archived" ? 0 : (loaded?.unread[id] ?? 0);
          return <Button key={id} type="button" size="xs" variant={folder === id ? "secondary" : "ghost"} aria-pressed={folder === id} onClick={() => setFolder(id)}>
            {label}{count ? <span className="rounded-full bg-accent/20 px-1.5 text-[11px] tabular-nums">{count}</span> : null}
          </Button>;
        })}
      </div>
      {problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : null}
      {!threads && !problem ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
      {threads?.length === 0 ? <p className="text-sm text-muted-foreground">{EMPTY[folder]}</p> : null}
      <ul className="space-y-1">
        {threads?.map((thread) => <li key={thread.id}>
          <button type="button" onClick={() => onOpen(thread.id)} className="flex w-full gap-2.5 rounded-xl p-2 text-left outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring">
            <span className="grid size-8 shrink-0 place-items-center rounded-full bg-accent/15 text-xs font-semibold" aria-hidden="true">{thread.title.charAt(0).toLocaleUpperCase()}</span>
            <span className="min-w-0 flex-1">
              <span className="flex items-baseline justify-between gap-2">
                <span className={`min-w-0 truncate text-sm ${thread.unread ? "font-semibold" : "font-medium"}`}>{thread.title}</span>
                {thread.last ? <span className="shrink-0 text-xs text-muted-foreground">{when(thread.last.at)}</span> : null}
              </span>
              <span className="flex items-center gap-2">
                <span className={`min-w-0 flex-1 truncate text-xs ${thread.unread ? "text-foreground" : "text-muted-foreground"}`}>{thread.last ? `${thread.last.mine ? "You: " : ""}${thread.last.body}` : ""}</span>
                {thread.muted ? <BellOff className="size-3 shrink-0 text-muted-foreground" aria-label="Muted" /> : null}
                {thread.unread ? <span className="size-2 shrink-0 rounded-full bg-accent" role="img" aria-label="Unread" /> : null}
              </span>
            </span>
          </button>
        </li>)}
      </ul>
    </div>
  </ScrollArea>;
}

/** Enter sends, Shift+Enter makes a new line. */
const isSend = (event: KeyboardEvent) => event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing;

function ThreadView({ id, pings, bar, onBack }: { id: string; pings: number; bar: HTMLElement | null; onBack: () => void }) {
  const changed = usePanelStore((state) => state.changed);
  const looking = usePanelStore((state) => state.active === "messages");
  const [again, setAgain] = useState(0);
  const [shown, setShown] = useState<Conversation>();
  const [older, setOlder] = useState<{ messages: Message[]; more: boolean }>();
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [reporting, setReporting] = useState(false);
  /** The same until the words change or the send worked. */
  const key = useRef<string | null>(null);
  const end = useRef<HTMLDivElement>(null);

  const reload = () => setAgain((count) => count + 1);

  useEffect(() => {
    if (!looking) return;
    let stale = false;
    messagesClient.read(id).then(
      (conversation) => {
        if (stale) return;
        setShown(conversation);
        setProblem(null);
        // In a hidden tab nobody has seen it yet; looking again reloads and marks it.
        if (conversation.thread.unread && conversation.thread.status === "active" && document.visibilityState === "visible") messagesClient.markRead(id).catch(() => {});
      },
      (failure) => { if (!stale) setProblem(errorText(failure)); },
    );
    return () => { stale = true; };
  }, [id, changed, looking, again, pings]);

  const newest = shown?.messages.at(-1)?.id;
  useEffect(() => { end.current?.scrollIntoView({ block: "nearest" }); }, [newest]);

  /** Runs a button's action; `leave` goes back to the list when the conversation is no longer here. */
  const act = async (work: () => Promise<unknown>, leave = false) => {
    setBusy(true);
    setProblem(null);
    try {
      await work();
      if (leave) onBack();
      else reload();
    } catch (failure) {
      setProblem(errorText(failure));
    } finally {
      setBusy(false);
    }
  };
  const update = (action: Act, leave = false) => void act(() => messagesClient.update(id, action), leave);

  const send = async () => {
    const body = draft.trim();
    if (!body || busy) return;
    setBusy(true);
    setProblem(null);
    key.current ??= crypto.randomUUID();
    try {
      await messagesClient.reply(id, body, key.current);
      key.current = null;
      setDraft("");
      reload();
    } catch (failure) {
      setProblem(errorText(failure));
    } finally {
      setBusy(false);
    }
  };

  const loadOlder = async () => {
    const first = (older?.messages[0] ?? shown?.messages[0])?.id;
    if (!first) return;
    try {
      const page = await messagesClient.read(id, first);
      setOlder({ messages: [...page.messages, ...(older?.messages ?? [])], more: page.more });
    } catch (failure) {
      setProblem(errorText(failure));
    }
  };

  if (!shown) return <div className="space-y-3 p-4">
    <Back title="Conversation" onBack={onBack} />
    {problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : <p className="text-sm text-muted-foreground">Loading…</p>}
  </div>;

  const { thread, canSend, blockedByMe } = shown;
  const request = thread.status === "request";
  // Older pages, then the newest page; a message in both is shown once.
  const first = shown.messages[0]?.id ?? Infinity;
  const messages = [...(older?.messages.filter((message) => message.id < first) ?? []), ...shown.messages];
  const more = older ? older.more : shown.more;
  const other = thread.kind === "direct" ? thread.people[0] : undefined;
  const reportAndBlock = () => {
    setReporting(false);
    void act(() => messagesClient.report(id, true), true);
  };

  return <div className="flex min-h-0 flex-1 flex-col">
    <AppBar slot={bar} menu={[
      ...(request ? [] : [
        { label: thread.muted ? "Unmute" : "Mute", icon: thread.muted ? Bell : BellOff, onSelect: () => update(thread.muted ? "unmute" : "mute") },
        { label: thread.archived ? "Move to inbox" : "Archive", icon: thread.archived ? ArchiveRestore : Archive, onSelect: () => update(thread.archived ? "unarchive" : "archive", !thread.archived) },
      ]),
      ...(other && !blockedByMe ? [{ label: "Block", icon: Ban, separated: true, onSelect: () => void act(() => messagesClient.block(other.id, true), true) }] : []),
      { label: "Report and block", icon: Flag, onSelect: () => setReporting(true) },
    ]} />
    <div className="border-b border-border px-3 py-2">
      <Back title={thread.title} onBack={onBack} />
    </div>
    <ScrollArea className="flex-1">
      <div className="mx-auto w-full max-w-md space-y-2 p-4">
        {more ? <div className="flex justify-center"><Button type="button" size="xs" variant="ghost" onClick={() => void loadOlder()}>Older messages</Button></div> : null}
        {messages.map((message) => <div key={message.id} className={`flex flex-col ${message.mine ? "items-end" : "items-start"}`}>
          {!message.mine && thread.kind === "group" ? <span className="px-1 text-xs text-muted-foreground">{message.author}</span> : null}
          <p className={`max-w-[85%] rounded-2xl px-3 py-1.5 text-sm break-words whitespace-pre-wrap ${message.mine ? "bg-foreground text-background" : "bg-muted text-foreground"}`}>{message.body}</p>
          <span className="px-1 text-[11px] text-muted-foreground">{when(message.at)}</span>
        </div>)}
        <div ref={end} />
      </div>
    </ScrollArea>
    <div className="space-y-2 border-t border-border p-3">
      {problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : null}
      {request ? <div className="space-y-2">
        <p className="text-sm text-muted-foreground">This is a message request. Accept it, or just reply, to move it to your inbox.</p>
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="accent" disabled={busy} onClick={() => update("accept")}>Accept</Button>
          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => update("decline", true)}>Decline</Button>
          <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setReporting(true)}>Report and block</Button>
        </div>
      </div> : null}
      {canSend ? <form onSubmit={(event) => { event.preventDefault(); void send(); }} className="flex items-end gap-2">
        <Textarea aria-label="Message" placeholder="Message" rows={1} maxLength={4000} className="max-h-40 min-h-9 flex-1 resize-none" value={draft} onChange={(event) => { key.current = null; setDraft(event.target.value); }} onKeyDown={(event) => { if (isSend(event)) { event.preventDefault(); void send(); } }} />
        <Button type="submit" size="sm" variant="accent" disabled={busy || !draft.trim()}>Send</Button>
      </form> : <div className="flex items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">{blockedByMe ? "You blocked them." : "You cannot message this person."}</p>
        {blockedByMe && other ? <Button type="button" size="xs" variant="outline" disabled={busy} onClick={() => void act(() => messagesClient.block(other.id, false))}>Unblock</Button> : null}
      </div>}
    </div>
    <Dialog open={reporting} onOpenChange={setReporting}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Report and block?</DialogTitle>
          <DialogDescription>This reports the conversation and blocks the sender.</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => setReporting(false)}>Cancel</Button>
          <Button type="button" variant="destructive" onClick={reportAndBlock}>Report and block</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </div>;
}

function Compose({ onBack, onSent }: { onBack: () => void; onSent: (id: string) => void }) {
  const [to, setTo] = useState<Listed[]>([]);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<{ query: string; people: Listed[] }>();
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const key = useRef<string | null>(null);
  const wanted = query.trim().replace(/^@/, "");

  useEffect(() => {
    if (wanted.length < 2) return;
    let stale = false;
    const timer = setTimeout(() => {
      messagesClient.find(wanted).then(
        (people) => { if (!stale) setFound({ query: wanted, people }); },
        (failure) => { if (!stale) setProblem(errorText(failure)); },
      );
    }, 250);
    return () => { stale = true; clearTimeout(timer); };
  }, [wanted]);

  const options = found?.query === wanted && wanted.length >= 2 ? found.people.filter((person) => !to.some((chosen) => chosen.id === person.id)) : undefined;
  const changed = () => { key.current = null; };

  const send = async (event: FormEvent) => {
    event.preventDefault();
    const handles = to.flatMap((person) => (person.handle ? [person.handle] : []));
    if (busy || !handles.length || !body.trim()) return;
    setBusy(true);
    setProblem(null);
    key.current ??= crypto.randomUUID();
    try {
      onSent((await messagesClient.send(handles, subject.trim(), body.trim(), key.current)).threadId);
    } catch (failure) {
      setProblem(errorText(failure));
      setBusy(false);
    }
  };

  return <ScrollArea className="flex-1">
    <form onSubmit={send} className="mx-auto w-full max-w-md space-y-3 p-4">
      <Back title="New message" onBack={onBack} />
      {to.length ? <ul className="flex flex-wrap gap-1">
        {to.map((person) => <li key={person.id}>
          <Button type="button" size="xs" variant="secondary" aria-label={`Remove ${person.name}`} onClick={() => { changed(); setTo(to.filter((other) => other.id !== person.id)); }}>{person.name}<X aria-hidden="true" /></Button>
        </li>)}
      </ul> : null}
      <Input aria-label="To" placeholder="To: a name or @handle" autoFocus value={query} onChange={(event) => setQuery(event.target.value)} />
      {options?.length === 0 ? <p className="text-xs text-muted-foreground">Nobody found. Only members who chose to be listed show here.</p> : null}
      {options?.length ? <ul className="space-y-1 rounded-xl border border-border bg-card p-1">
        {options.map((person) => <li key={person.id}>
          <button type="button" onClick={() => { changed(); setTo([...to, person]); setQuery(""); }} className="w-full rounded-lg px-2 py-1.5 text-left outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring">
            <span className="block truncate text-sm font-medium">{person.name} <span className="font-normal text-muted-foreground">@{person.handle}</span></span>
            {person.about ? <span className="block truncate text-xs text-muted-foreground">{person.about}</span> : null}
          </button>
        </li>)}
      </ul> : null}
      <Input aria-label="Subject" placeholder="Subject (optional)" maxLength={120} value={subject} onChange={(event) => { changed(); setSubject(event.target.value); }} />
      <Textarea aria-label="Message" placeholder="Message" maxLength={4000} rows={4} value={body} onChange={(event) => { changed(); setBody(event.target.value); }} />
      {problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : null}
      <Button type="submit" size="sm" variant="accent" disabled={busy || !to.length || !body.trim()}>{busy ? "Sending…" : "Send"}</Button>
    </form>
  </ScrollArea>;
}

/** What other members can see and use to write to you, and who you blocked. */
function ProfileView({ onBack }: { onBack: () => void }) {
  const [saved, setSaved] = useState<Profile>();
  const [handle, setHandle] = useState("");
  const [about, setAbout] = useState("");
  const [listed, setListed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const fill = (own: Profile) => {
    setSaved(own);
    setHandle(own.profile.handle ?? "");
    setAbout(own.profile.about);
    setListed(own.profile.listed);
  };

  useEffect(() => {
    let stale = false;
    messagesClient.me().then(
      (own) => { if (!stale) fill(own); },
      (failure) => { if (!stale) setProblem(errorText(failure)); },
    );
    return () => { stale = true; };
  }, []);

  const attempt = async (work: () => Promise<void>) => {
    setBusy(true);
    setProblem(null);
    setNote(null);
    try {
      await work();
    } catch (failure) {
      setProblem(errorText(failure));
    } finally {
      setBusy(false);
    }
  };
  const save = (event: FormEvent) => {
    event.preventDefault();
    void attempt(async () => {
      fill(await messagesClient.save({ about, listed, ...(handle.trim() ? { handle: handle.trim() } : {}) }));
      setNote("Saved.");
    });
  };
  const unblock = (id: string) => void attempt(async () => {
    await messagesClient.block(id, false);
    setSaved(await messagesClient.me());
  });

  return <ScrollArea className="flex-1">
    <div className="mx-auto w-full max-w-md space-y-4 p-4">
      <Back title="Your profile" onBack={onBack} />
      {!saved && !problem ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
      {saved ? <form onSubmit={save} className="space-y-3">
        <div className="space-y-1">
          <Label htmlFor="profile-handle">Handle</Label>
          <Input id="profile-handle" placeholder="yourname" maxLength={31} value={handle} onChange={(event) => setHandle(event.target.value)} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="profile-about">About</Label>
          <Textarea id="profile-about" maxLength={500} value={about} onChange={(event) => setAbout(event.target.value)} />
        </div>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-0.5 accent-accent" checked={listed} onChange={(event) => setListed(event.target.checked)} />
          <span>Let members find me and write to me</span>
        </label>
        <div className="flex items-center gap-2">
          <Button type="submit" size="sm" variant="accent" disabled={busy}>Save</Button>
          {note ? <p role="status" className="text-xs text-muted-foreground">{note}</p> : null}
        </div>
      </form> : null}
      {problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : null}
      {saved?.blocked.length ? <section className="space-y-2">
        <h4 className="text-sm font-medium">Blocked</h4>
        <ul className="space-y-1">
          {saved.blocked.map((person) => <li key={person.id} className="flex items-center justify-between gap-2 text-sm">
            <span className="min-w-0 truncate">{person.name}</span>
            <Button type="button" size="xs" variant="outline" disabled={busy} onClick={() => unblock(person.id)}>Unblock</Button>
          </li>)}
        </ul>
      </section> : null}
    </div>
  </ScrollArea>;
}
