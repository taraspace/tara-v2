"use client";

import { useRef, useState } from "react";
import { Archive, ArchiveRestore, ArrowLeft, FilePlus2, History, Pencil } from "lucide-react";
import { TeamNoteChanged, type TeamNote, type TeamRef, type TeamRole } from "@tara/sdk";

import { useAct } from "@/components/panel/use-act";
import { Loading, Problem, TAP, useTeamRead } from "@/components/teams/shared";
import { MessageResponse } from "@tara/ui/chat/message";
import { Button } from "@tara/ui/ui/button";
import { Input } from "@tara/ui/ui/input";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { MAX_BODY, MAX_TITLE, titleFrom } from "@/lib/notes/client";
import { teamsClient } from "@/lib/teams/client";
import { changedBy, newest, theirs } from "@/lib/teams/notes";
import { ago } from "@/lib/teams/words";
import { useUnsavedWarning } from "@/lib/use-unsaved-warning";
import { draftKey, useTeamStore } from "@/stores/team-store";

export function TeamNotesScreen({ team, role }: { team: TeamRef; role: TeamRole }) {
  const note = useTeamStore((state) => state.note);
  return note === null ? <List team={team} /> : <OneNote key={`${team.id}:${note}`} team={team} id={note} role={role} />;
}

function List({ team }: { team: TeamRef }) {
  const [query, setQuery] = useState("");
  const [archived, setArchived] = useState(false);
  const { data: notes, problem, reload } = useTeamRead(`notes:${team.id}:${archived}:${query}`, () => teamsClient.notes(team.id, query, archived));
  const show = useTeamStore((state) => state.showNote);
  return <ScrollArea className="flex-1">
    <div className="mx-auto w-full max-w-md space-y-3 p-4">
      <div className="flex gap-2">
        <Input aria-label="Search notes" placeholder={archived ? "Search archived notes" : "Search notes"} maxLength={200} value={query} onChange={(event) => setQuery(event.target.value)} className="h-11 min-w-0 flex-1" />
        <Button type="button" variant="accent" className={TAP} onClick={() => show("new")}><FilePlus2 aria-hidden="true" />New</Button>
      </div>
      <Button type="button" variant="ghost" className={TAP} aria-pressed={archived} onClick={() => setArchived(!archived)}>
        {archived ? <ArrowLeft aria-hidden="true" /> : <Archive aria-hidden="true" />}{archived ? "Back to notes" : "Archived"}
      </Button>
      {problem ? <div className="space-y-2"><Problem text={problem} /><Button type="button" variant="outline" className={TAP} onClick={reload}>Try again</Button></div> : null}
      {!notes ? (problem ? null : <Loading />)
        : notes.length === 0 ? <p className="text-sm text-muted-foreground">{query ? "Nothing matches." : archived ? "Nothing archived." : "No notes yet. Write one, or ask Tara to."}</p>
          : <ul className="space-y-2">{notes.map((entry) => <li key={entry.id}>
            <button type="button" onClick={() => show(entry.id)} className="w-full rounded-xl border border-border p-3 text-left outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring">
              <span className="block truncate text-sm font-medium">{entry.title}</span>
              <span className="line-clamp-2 text-xs break-words text-muted-foreground">{entry.preview}</span>
              <span className="mt-1 block truncate text-xs text-muted-foreground">Changed by {changedBy(entry)} · {ago(entry.updatedAt)}</span>
            </button>
          </li>)}</ul>}
    </div>
  </ScrollArea>;
}

function OneNote({ team, id, role }: { team: TeamRef; id: string; role: TeamRole }) {
  const fresh = id === "new";
  const key = draftKey(team.id, id);
  const draft = useTeamStore((state) => state.drafts[key]);
  const setDraft = useTeamStore((state) => state.setDraft);
  const show = useTeamStore((state) => state.showNote);
  const read = useTeamRead(`note:${team.id}:${id}`, () => (fresh ? Promise.resolve(null) : teamsClient.note(team.id, id)));
  // What a save or a refused save answered with; it may be newer than what was last read.
  const [answered, setAnswered] = useState<TeamNote | null>(null);
  const [refused, setRefused] = useState(false);
  const [peek, setPeek] = useState(false);
  const [history, setHistory] = useState(false);
  const { busy, problem, act } = useAct(read.reload);
  // A new note is written once, however often Save is pressed.
  const once = useRef(draft?.key ?? "");

  const note = newest(read.data, answered);
  const writing = draft ?? (fresh ? { title: "", markdown: "", base: 0, key: "" } : null);
  const other = draft ? theirs(draft, note) : null;
  const dirty = !!draft && (fresh ? (draft.title + draft.markdown).trim() !== "" : draft.title !== note?.title || draft.markdown !== note?.markdown);
  useUnsavedWarning(dirty, "notes");

  const change = (next: { title?: string; markdown?: string }) => {
    once.current ||= crypto.randomUUID();
    setDraft(key, { ...(writing ?? { title: "", markdown: "", base: 0 }), ...next, key: once.current });
  };
  const stopWriting = () => {
    setDraft(key, null);
    setRefused(false);
    setPeek(false);
  };
  const save = (base = draft?.base ?? 0) => void act(async () => {
    const sent = useTeamStore.getState().drafts[key];
    if (!sent) return;
    const title = sent.title.trim() || titleFrom(sent.markdown);
    let saved: TeamNote;
    try {
      saved = fresh
        ? await teamsClient.writeNote(team.id, title, sent.markdown, sent.key)
        : await teamsClient.updateNote(team.id, id, { version: base, title, markdown: sent.markdown });
    } catch (failure) {
      if (!(failure instanceof TeamNoteChanged)) throw failure;
      setAnswered(failure.note);
      setRefused(true);
      return;
    }
    setAnswered(saved);
    setRefused(false);
    setPeek(false);
    // What was typed while saving stays, on top of what was just saved.
    const now = useTeamStore.getState().drafts[key];
    setDraft(key, now && now !== sent && !fresh ? { ...now, base: saved.version } : null);
    if (fresh) show(saved.id);
  });
  /** Keeps what is being written over what is there now; a save that was refused is sent again. */
  const keepMine = () => {
    if (!draft || !other) return;
    setDraft(key, { ...draft, base: other.version });
    setPeek(false);
    if (refused) save(other.version);
    setRefused(false);
  };
  const archive = (archived: boolean) => void act(async () => {
    if (!note) return;
    setAnswered(await teamsClient.updateNote(team.id, id, { version: note.version, archived }));
    if (archived) show(null);
  });

  if (history && note) return <Versions team={team} note={note} onBack={() => setHistory(false)} onRestored={(restored) => { setAnswered(restored); setHistory(false); }} />;

  return <div className="flex min-h-0 flex-1 flex-col">
    <div className="flex flex-wrap items-center gap-1 border-b border-border p-2">
      <Button type="button" variant="ghost" size="icon" className="size-11" aria-label="Back to notes" onClick={() => show(null)}><ArrowLeft aria-hidden="true" /></Button>
      {writing ? <Input aria-label="Title" placeholder="Title" maxLength={MAX_TITLE} value={writing.title} onChange={(event) => change({ title: event.target.value })} className="h-11 min-w-0 flex-1" />
        : <h3 className="min-w-0 flex-1 truncate px-1 text-sm font-medium">{note?.title}</h3>}
      {writing ? <>
        {fresh ? null : <Button type="button" variant="ghost" className={TAP} disabled={busy} onClick={stopWriting}>{dirty ? "Discard" : "Done"}</Button>}
        <Button type="button" variant="accent" className={TAP} disabled={busy || !dirty || !!other || writing.markdown.length > MAX_BODY} onClick={() => save()}>Save</Button>
      </> : note ? <>
        <Button type="button" variant="ghost" size="icon" className="size-11" aria-label="Earlier versions" title="Earlier versions" onClick={() => setHistory(true)}><History aria-hidden="true" /></Button>
        {role === "member" ? null : <Button type="button" variant="ghost" size="icon" className="size-11" aria-label={note.archived ? "Bring back" : "Archive"} title={note.archived ? "Bring back" : "Archive"} disabled={busy} onClick={() => archive(!note.archived)}>{note.archived ? <ArchiveRestore aria-hidden="true" /> : <Archive aria-hidden="true" />}</Button>}
        <Button type="button" variant="outline" className={TAP} onClick={() => setDraft(key, { title: note.title, markdown: note.markdown, base: note.version, key: "" })}><Pencil aria-hidden="true" />Edit</Button>
      </> : null}
    </div>
    {note ? <p className="px-4 pt-2 text-xs text-muted-foreground" aria-live="polite">Changed by {changedBy(note)} · {ago(note.updatedAt)}</p> : null}
    {problem || read.problem ? <div className="px-4 py-2"><Problem text={problem ?? read.problem} /></div> : null}
    {other ? <div role="alert" className="space-y-2 border-b border-border px-4 py-2 text-sm">
      <p>{changedBy(other)} changed this note while you were writing.</p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" className={TAP} aria-pressed={peek} onClick={() => setPeek(!peek)}>{peek ? "Back to mine" : "See theirs"}</Button>
        <Button type="button" variant="accent" className={TAP} disabled={busy} onClick={keepMine}>Keep mine</Button>
        {peek ? <Button type="button" variant="ghost" className={TAP} onClick={stopWriting}>Use theirs, drop mine</Button> : null}
      </div>
    </div> : null}
    {peek && other ? <Reading title={other.title} markdown={other.markdown} />
      : writing ? <textarea value={writing.markdown} maxLength={MAX_BODY} onChange={(event) => change({ markdown: event.target.value })} aria-label="Note" placeholder="Write in Markdown…" className="min-h-0 flex-1 resize-none bg-transparent p-4 text-base leading-relaxed outline-none placeholder:text-muted-foreground sm:text-sm" />
        : note ? <Reading markdown={note.markdown} /> : read.problem ? null : <Loading />}
  </div>;
}

function Reading({ title, markdown }: { title?: string; markdown: string }) {
  return <ScrollArea className="flex-1">
    <div className="p-4 text-sm leading-relaxed break-words">
      {title ? <h4 className="mb-2 font-medium">{title}</h4> : null}
      <MessageResponse>{markdown}</MessageResponse>
    </div>
  </ScrollArea>;
}

function Versions({ team, note, onBack, onRestored }: { team: TeamRef; note: TeamNote; onBack: () => void; onRestored: (note: TeamNote) => void }) {
  const list = useTeamRead(`versions:${team.id}:${note.id}`, () => teamsClient.versions(team.id, note.id));
  const [looking, setLooking] = useState<number | null>(null);
  const old = useTeamRead(`version:${note.id}:${looking}`, () => (looking === null ? Promise.resolve(null) : teamsClient.version(team.id, note.id, looking)), false);
  const { busy, problem, act } = useAct(() => {});
  const bringBack = () => void act(async () => {
    if (looking === null) return;
    onRestored(await teamsClient.restoreNote(team.id, note.id, note.version, looking));
  });
  return <div className="flex min-h-0 flex-1 flex-col">
    <div className="flex items-center gap-1 border-b border-border p-2">
      <Button type="button" variant="ghost" size="icon" className="size-11" aria-label={looking === null ? "Back to the note" : "Back to the versions"} onClick={() => (looking === null ? onBack() : setLooking(null))}><ArrowLeft aria-hidden="true" /></Button>
      <h3 className="min-w-0 flex-1 truncate text-sm font-medium">{looking === null ? "Earlier versions" : (old.data?.title ?? "Version")}</h3>
      {looking === null || looking === note.version ? null : <Button type="button" variant="accent" className={TAP} disabled={busy || !old.data} onClick={bringBack}>Bring back</Button>}
    </div>
    <div className="px-4"><Problem text={problem ?? (looking === null ? list.problem : old.problem)} /></div>
    {looking !== null ? (old.data ? <Reading markdown={old.data.markdown} /> : old.problem ? null : <Loading />)
      : !list.data ? (list.problem ? null : <Loading />)
        : <ScrollArea className="flex-1"><ul className="space-y-1 p-2">{list.data.map((version) => <li key={version.version}>
          <button type="button" onClick={() => setLooking(version.version)} className="min-h-11 w-full rounded-lg px-2 py-1.5 text-left outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring">
            <span className="block truncate text-sm">{version.title}{version.version === note.version ? " (now)" : ""}</span>
            <span className="block truncate text-xs text-muted-foreground">{changedBy(version)} · {ago(version.at)}</span>
          </button>
        </li>)}</ul></ScrollArea>}
  </div>;
}
