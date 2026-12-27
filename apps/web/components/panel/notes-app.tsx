"use client";
/* eslint-disable react-hooks/set-state-in-effect -- images resolve async into shown text */

import { useEffect, useRef, useState } from "react";
import { Archive, ArchiveRestore, ArrowLeft, Copy, Download, FilePlus2, ImagePlus, MessageSquarePlus, Pencil, RefreshCw, Trash2 } from "lucide-react";

import { MessageResponse } from "@tara/ui/chat/message";
import { confirmAction } from "@/components/confirm-host";
import { AppBar } from "@/components/panel/app-bar";
import { useAct } from "@/components/panel/use-act";
import { Button } from "@tara/ui/ui/button";
import { Input } from "@tara/ui/ui/input";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { errorText } from "@/lib/api";
import { authorization } from "@/lib/core";
import { download } from "@/lib/download";
import { useUnsavedWarning } from "@/lib/use-unsaved-warning";
import { MAX_BODY, MAX_TITLE, notesClient, titleFrom, type Note, type NoteSummary } from "@/lib/notes/client";
import { usePanelStore } from "@/stores/panel-store";
import { useWorkspaceStore } from "@/stores/workspace-store";

/** The note a browser keeps for someone signed out, and what was jotted before notes lived on the account. */
const localKey = (owner: string) => `tara:v2:note:${owner}`;

function saved(key: string) {
  try {
    return localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

type Props = { bar: HTMLElement | null; onText: (text: string) => void };

/** Notes in Orbit: on the account when signed in, so Tara and every device see them; in this browser when not. */
export function NotesApp(props: Props) {
  const viewer = useWorkspaceStore((state) => state.viewer);
  if (viewer.status === "loading") return <p className="p-4 text-sm text-muted-foreground">Loading…</p>;
  if (viewer.status !== "user") return <LocalNote storageKey={localKey("guest")} {...props} />;
  return <AccountNotes key={viewer.user.id} storageKey={localKey(viewer.user.id)} {...props} />;
}

function AccountNotes({ storageKey, bar, onText }: Props & { storageKey: string }) {
  const note = usePanelStore((state) => state.note);
  const setNote = usePanelStore((state) => state.setNote);
  if (note === null) return <List storageKey={storageKey} bar={bar} onOpen={setNote} />;
  return <OneNote key={note} id={note} bar={bar} onText={onText} onBack={() => setNote(null)} onMade={setNote} />;
}

function List({ storageKey, bar, onOpen }: { storageKey: string; bar: HTMLElement | null; onOpen: (id: string) => void }) {
  const changed = usePanelStore((state) => state.changed);
  const looking = usePanelStore((state) => state.active === "notes");
  const [query, setQuery] = useState("");
  const [archived, setArchived] = useState(false);
  const [again, setAgain] = useState(0);
  const [notes, setNotes] = useState<NoteSummary[]>();
  const [loadProblem, setLoadProblem] = useState<string | null>(null);
  const [local, setLocal] = useState(() => saved(storageKey).trim());
  const key = useRef("");
  const reload = () => setAgain((count) => count + 1);
  const { busy, problem, act } = useAct(reload);

  useEffect(() => {
    if (!looking) return;
    let stale = false;
    notesClient.list(query, archived).then(
      (found) => { if (!stale) { setNotes(found); setLoadProblem(null); } },
      (failure) => { if (!stale) setLoadProblem(errorText(failure)); },
    );
    return () => { stale = true; };
  }, [query, archived, looking, changed, again]);

  const moveLocal = () => void act(async () => {
    key.current ||= crypto.randomUUID();
    await notesClient.write(titleFrom(local), local.slice(0, MAX_BODY), key.current);
    // Only once the account has it.
    try {
      localStorage.removeItem(storageKey);
    } catch { /* private mode */ }
    setLocal("");
  });

  return <ScrollArea className="flex-1">
    <AppBar slot={bar} menu={[
      { label: archived ? "Back to notes" : "Archived notes", icon: archived ? ArrowLeft : Archive, onSelect: () => { setNotes(undefined); setArchived(!archived); } },
      { label: "Refresh", icon: RefreshCw, onSelect: reload },
    ]}>
      <Button type="button" size="xs" variant="accent" onClick={() => onOpen("new")}><FilePlus2 aria-hidden="true" />New</Button>
    </AppBar>
    <div className="mx-auto w-full max-w-md space-y-3 p-4">
      <Input aria-label="Search notes" placeholder={archived ? "Search archived notes" : "Search notes"} maxLength={200} value={query} onChange={(change) => setQuery(change.target.value)} />
      {local ? <div className="space-y-2 rounded-xl border border-border p-3">
        <p className="text-xs text-muted-foreground">A note saved only in this browser:</p>
        <p className="line-clamp-2 text-sm break-words">{local}</p>
        <Button type="button" size="xs" variant="outline" disabled={busy} onClick={moveLocal}>Move to my account</Button>
      </div> : null}
      {problem || loadProblem ? <p role="alert" className="text-sm text-destructive">{problem ?? loadProblem}</p> : null}
      {!notes ? (loadProblem ? null : <p className="text-sm text-muted-foreground">Loading…</p>)
        : notes.length === 0 ? <p className="text-sm text-muted-foreground">{query ? "Nothing matches." : archived ? "Nothing archived." : "No notes yet. Write one, or ask Tara to research something."}</p>
          : <ul className="space-y-2">{notes.map((entry) => <li key={entry.id}>
            <button type="button" onClick={() => onOpen(entry.id)} className="w-full rounded-xl border border-border p-3 text-left outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring">
              <span className="block truncate text-sm font-medium">{entry.title}</span>
              <span className="line-clamp-2 text-xs break-words text-muted-foreground">{entry.preview}</span>
            </button>
          </li>)}</ul>}
    </div>
  </ScrollArea>;
}

type Draft = { title: string; markdown: string };

/** `id` "new" is one not saved yet. */
function OneNote({ id, bar, onText, onBack, onMade }: { id: string; bar: HTMLElement | null; onText: (text: string) => void; onBack: () => void; onMade: (id: string) => void }) {
  const fresh = id === "new";
  const changed = usePanelStore((state) => state.changed);
  const looking = usePanelStore((state) => state.active === "notes");
  const [note, setNote] = useState<Note>();
  /** Null while reading. What is being typed is not replaced by what is read again. */
  const [draft, setDraft] = useState<Draft | null>(fresh ? { title: "", markdown: "" } : null);
  const [again, setAgain] = useState(0);
  const [loadProblem, setLoadProblem] = useState<string | null>(null);
  const key = useRef("");
  const { busy, problem, act } = useAct(() => { setDraft(null); setAgain((count) => count + 1); });

  useEffect(() => {
    if (!looking || fresh) return;
    let stale = false;
    notesClient.read(id).then(
      (found) => { if (!stale) { setNote(found); setLoadProblem(null); } },
      (failure) => { if (!stale) setLoadProblem(errorText(failure)); },
    );
    return () => { stale = true; };
  }, [id, fresh, looking, changed, again]);

  const text = draft?.markdown ?? note?.markdown ?? "";
  const title = draft ? draft.title.trim() || titleFrom(draft.markdown) : (note?.title ?? "");
  const empty = !text.trim();
  /** `orbit:image:{key}` refs become fetched object URLs, so pictures load with the sign-in, not a bare img. */
  const [shown, setShown] = useState(text);
  const shownUrls = useRef<string[]>([]);
  useEffect(() => {
    let stale = false;
    const keys = [...new Set([...text.matchAll(/orbit:image:([^\s)]+)/g)].map((match) => match[1]!))];
    shownUrls.current.forEach((url) => URL.revokeObjectURL(url));
    shownUrls.current = [];
    if (!keys.length) {
      setShown(text);
      return () => { stale = true; };
    }
    void (async () => {
      const authz = await authorization().catch(() => null);
      if (!authz || stale) {
        if (!stale) setShown(text);
        return;
      }
      let out = text;
      for (const key of keys) {
        try {
          const response = await fetch(`/gateway/v1/orbits/notes/images?key=${encodeURIComponent(key)}`, { headers: authz });
          if (!response.ok || stale) continue;
          const url = URL.createObjectURL(await response.blob());
          shownUrls.current.push(url);
          out = out.split(`orbit:image:${key}`).join(url);
        } catch {
          /* keep the reference text when a picture cannot be read */
        }
      }
      if (!stale) setShown(out);
    })();
    return () => { stale = true; };
  }, [text]);

  const save = () => void act(async () => {
    if (!draft) return;
    if (fresh) {
      key.current ||= crypto.randomUUID();
      onMade(await notesClient.write(title, draft.markdown, key.current));
    } else await notesClient.update(id, { title, markdown: draft.markdown });
  });
  const archive = (archived: boolean) => void act(async () => {
    await notesClient.update(id, { archived });
    if (archived) onBack();
  });
  const dirty = draft !== null && (fresh ? !empty || draft.title.trim() !== "" : draft.title !== note?.title || draft.markdown !== note?.markdown);
  useUnsavedWarning(dirty, "notes");
  const leave = async () => {
    if (dirty && !await confirmAction({ title: "Leave without saving?", description: "What you changed in this note will be lost.", confirm: "Leave", destructive: true })) return;
    onBack();
  };

  const photo = useRef<HTMLInputElement>(null);
  const addPicture = (file: File) => void act(async () => {
    if (!draft || file.size > 1024 * 1024) throw new Error("That picture is too large (1 MB max).");
    const authz = await authorization();
    const response = await fetch("/gateway/v1/orbits/notes/images", { method: "POST", headers: { ...authz, "content-type": file.type || "application/octet-stream" }, body: file });
    if (!response.ok) throw new Error("The picture could not be kept. Try again.");
    const saved = (await response.json()) as { key: string };
    setDraft({ ...draft, markdown: `${draft.markdown}${draft.markdown.endsWith("\n") || !draft.markdown ? "" : "\n"}\n![${file.name || "picture"}](orbit:image:${saved.key})\n` });
  });

  return <div className="flex min-h-0 flex-1 flex-col">
    <input ref={photo} type="file" accept="image/jpeg,image/png,image/webp,image/gif" hidden onChange={(event) => {
      const file = event.target.files?.[0];
      event.target.value = "";
      if (file) addPicture(file);
    }} />
    <AppBar slot={bar} crumbs={[{ label: "Notes", onSelect: () => void leave() }, { label: draft ? (fresh ? "New note" : "Editing") : note?.title ?? "Note" }]} menu={[
      ...(draft ? [{ label: "Add to chat", icon: MessageSquarePlus, onSelect: () => onText(text.trim()), disabled: empty }] : []),
      { label: "Copy all", icon: Copy, onSelect: () => void act(() => navigator.clipboard.writeText(text)), disabled: empty },
      { label: "Download as Markdown", icon: Download, onSelect: () => download("note.md", new Blob([text], { type: "text/markdown" })), disabled: empty },
      ...(draft && !fresh ? [{ label: "Discard changes", icon: Trash2, onSelect: () => setDraft(null), disabled: !dirty }] : []),
      ...(note ? [{ label: note.archived ? "Bring back" : "Archive", icon: note.archived ? ArchiveRestore : Archive, onSelect: () => archive(!note.archived), separated: true }] : []),
    ]}>
      {draft ? <>
        <Button type="button" size="icon-xs" variant="ghost" className="pointer-coarse:size-10" aria-label="Add picture" title="Add a picture (1 MB max)" onClick={() => photo.current?.click()}><ImagePlus aria-hidden="true" /></Button>
        <Button type="button" size="xs" variant="accent" className="pointer-coarse:h-10" disabled={busy || !dirty || draft.markdown.length > MAX_BODY} onClick={save}>Save</Button>
      </> : note ? <>
        <Button type="button" size="icon-xs" variant="ghost" className="pointer-coarse:size-10" aria-label="Add to chat" title="Add to chat" disabled={empty} onClick={() => onText(text.trim())}><MessageSquarePlus aria-hidden="true" /></Button>
        <Button type="button" size="icon-xs" variant="ghost" className="pointer-coarse:size-10" aria-label="Edit" title="Edit" onClick={() => setDraft({ title: note.title, markdown: note.markdown })}><Pencil aria-hidden="true" /></Button>
      </> : null}
    </AppBar>
    {problem || loadProblem ? <p role="alert" className="px-4 py-2 text-sm text-destructive">{problem ?? loadProblem}</p> : null}
    {draft ? <input aria-label="Title" placeholder="Title" maxLength={MAX_TITLE} value={draft.title} onChange={(change) => setDraft({ ...draft, title: change.target.value })} className="w-full shrink-0 bg-transparent px-4 pt-4 text-lg font-semibold outline-none placeholder:text-muted-foreground" /> : null}
    {draft ? <textarea
      value={draft.markdown}
      maxLength={MAX_BODY}
      onChange={(change) => setDraft({ ...draft, markdown: change.target.value })}
      aria-label="Note"
      placeholder="Jot something down…"
      className="min-h-0 flex-1 resize-none bg-transparent p-4 text-sm leading-relaxed outline-none placeholder:text-muted-foreground"
    /> : note ? <ScrollArea className="flex-1"><div className="p-4 text-sm leading-relaxed break-words"><MessageResponse>{shown}</MessageResponse></div></ScrollArea>
      : loadProblem ? null : <p className="p-4 text-sm text-muted-foreground">Loading…</p>}
  </div>;
}

function LocalNote({ storageKey, bar, onText }: Props & { storageKey: string }) {
  const [text, setText] = useState(() => saved(storageKey));
  const empty = !text.trim();

  const keep = (next: string) => {
    setText(next);
    try {
      localStorage.setItem(storageKey, next);
    } catch { /* private mode: kept for this visit */ }
  };

  return <div className="flex min-h-0 flex-1 flex-col">
    <AppBar slot={bar} menu={[
      { label: "Download as text", icon: Download, onSelect: () => download("note.txt", new Blob([text], { type: "text/plain" })), disabled: empty },
    ]}>
      <Button type="button" variant="accent" size="xs" aria-label="Add to chat" title="Add to chat" disabled={empty} onClick={() => onText(text.trim())}><MessageSquarePlus aria-hidden="true" /><span className="hidden @3xs:inline">Add to chat</span></Button>
    </AppBar>
    <textarea
      value={text}
      onChange={(event) => keep(event.target.value)}
      aria-label="Note"
      placeholder="Jot something down…"
      className="min-h-0 flex-1 resize-none bg-transparent p-4 text-sm leading-relaxed outline-none placeholder:text-muted-foreground"
    />
    <p className="px-4 py-1.5 text-xs text-muted-foreground">Saved in this browser. Sign in to keep notes on your account.</p>
  </div>;
}
