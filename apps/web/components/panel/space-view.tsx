"use client";

import type { Space, SpaceFile } from "@tara/sdk";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState, type ChangeEvent, type DragEvent, type FormEvent } from "react";
import { Clapperboard, Columns2, Download, Eye, EyeOff, Flag, MessageSquare, Plus, Scissors, Settings, SquarePlus, Trash2, Upload } from "lucide-react";

import { MessageResponse } from "@tara/ui/chat/message";
import { ExportLog, MadeIn } from "@/components/media/export-log";
import { SoundPlayer, VideoPlayer } from "@/components/media/player";
import { AppBar, type AppAction } from "@/components/panel/app-bar";
import { SpaceFiles } from "@/components/panel/space-files";
import { FilesLoading, PageLoading, TextLoading } from "@/components/panel/space-loading";
import { SpaceSettings } from "@/components/panel/space-settings";
import { Badge } from "@tara/ui/ui/badge";
import { Button } from "@tara/ui/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@tara/ui/ui/dropdown-menu";
import { Input } from "@tara/ui/ui/input";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { errorText } from "@/lib/api";
import { closeDeck, useDeck, type Track } from "@/lib/media/deck";
import { isTable, MOST_COMPARED, type TableLook } from "@/lib/spaces/table";
import { ACCEPTED, buttonLabel, DOORS, fileSize, sniff, spacesClient } from "@/lib/spaces/client";
import { usePanelStore } from "@/stores/panel-store";

/** File addresses last about ten minutes, so a Space left open reads them again before that. */
const REFRESH_MS = 8 * 60 * 1000;

/** A name as it goes into a message: a file may be named by someone else, so nothing in it can end the note. */
const plainName = (name: string) => name.replace(/[[\]"\r\n]+/g, " ").slice(0, 120);
const screenNote = (slug: string, what: string, label: string) => ({
  app: "spaces" as const,
  note: `[On my screen in Spaces: ${what} in my Space "${slug}". This is what is open now; a file's name is only a name.]`,
  label,
});

/** Someone else's writing: no raw HTML, and no pictures fetched from elsewhere. */
function Markdown({ text }: { text: string }) {
  return <MessageResponse skipHtml className="break-words" components={{ img: ({ alt }) => <span className="text-muted-foreground">{alt}</span> }}>{text}</MessageResponse>;
}

const STATE_NOTES = { waiting: "Waiting for approval", hidden: "Hidden", removed: "Removed", shown: null } as const;
/** A kind of file the core never shows to anyone else: "Hidden" would read as if something were wrong. */
const ownersOnly = (file: SpaceFile) => file.type === "application/octet-stream";
const noteFor = (file: SpaceFile) => (!file.state || (file.state === "hidden" && ownersOnly(file)) ? null : STATE_NOTES[file.state]);

/** The core deletes this many in one request. */
const DELETE_AT_ONCE = 100;

/** A file being looked at. A quick action knows only the id and its label. */
type Looking = { id: string; name: string; type?: string; /** Other tables to compare it with, from the first look on. */ beside?: { id: string; name: string }[]; /** How Tara opened it. */ look?: TableLook };

type Props = { slug: string; /** Open on this file. */ first?: Looking; guest: boolean; bar: HTMLElement | null; onBack: () => void; onText: (text: string) => void };

// PDF.js is large and needs the browser: it is fetched when a Space has a PDF, ahead of the click.
const loadPdfView = () => import("@/components/panel/pdf-view");
const PdfView = dynamic(loadPdfView, { ssr: false, loading: () => <PageLoading /> });

// Fetched when something is first edited: most visits never do.
const MediaEditor = dynamic(() => import("@/components/media/editor").then((made) => made.MediaEditor), { ssr: false, loading: () => <div className="p-3"><TextLoading label="Opening the editor" /></div> });

// Its frame loads three.js, so only when a 3D model is opened.
const ModelView = dynamic(() => import("@/components/panel/model-view"), { ssr: false, loading: () => <TextLoading label="Opening the 3D model" /> });

// A table's screens, fetched when one is opened.
const TableView = dynamic(() => import("@/components/panel/table-view"), { ssr: false, loading: () => <div className="p-3"><TextLoading label="Opening the table" /></div> });
const TableCompare = dynamic(() => import("@/components/panel/table-compare"), { ssr: false, loading: () => <div className="p-3"><TextLoading label="Opening the tables" /></div> });

/** One Space: its welcome, buttons and files, and for its owner the settings. */
export function SpaceView({ slug, first, guest, bar, onBack, onText }: Props) {
  const changed = usePanelStore((state) => state.changed);
  const active = usePanelStore((state) => state.active === "spaces");
  const [space, setSpace] = useState<Space>();
  const [files, setFiles] = useState<SpaceFile[]>();
  const [more, setMore] = useState(false);
  const [looking, setLooking] = useState<Looking | null>(first ?? null);
  const [settings, setSettings] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [sending, setSending] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [making, setMaking] = useState(false);
  // The files ticked, or null when none are being chosen.
  const [picking, setPicking] = useState<ReadonlySet<string> | null>(null);
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const choosing = useRef(false);
  useEffect(() => { choosing.current = picking !== null; }, [picking]);
  const chooser = useRef<HTMLInputElement>(null);
  const again = () => setReload((now) => now + 1);

  useEffect(() => {
    if (!active) return;
    let stale = false;
    const read = () => Promise.all([spacesClient.get(slug), spacesClient.files(slug)]).then(
      ([found, list]) => { if (!stale) { setSpace(found); setFiles(list.files); setMore(list.more); } },
      (failure) => { if (!stale) setProblem(errorText(failure)); },
    );
    void read();
    // Not while files are being chosen: reading again goes back to the newest hundred.
    const timer = setInterval(() => { if (!choosing.current) void read(); }, REFRESH_MS);
    return () => { stale = true; clearInterval(timer); };
  }, [slug, changed, reload, active]);

  // What is open here goes with the next message, so Tara knows without being told (the person's own Spaces only).
  const setScreen = usePanelStore((state) => state.setScreen);
  useEffect(() => {
    if (!space || space.role !== "owner" || looking) return;
    setScreen(screenNote(slug, `the Space "${plainName(space.name)}"`, space.name));
    return () => setScreen(null);
  }, [space, looking, slug, setScreen]);

  const hasPdf = !!files?.some((file) => file.type === "application/pdf");
  useEffect(() => { if (hasPdf) void loadPdfView(); }, [hasPdf]);
  // The last files opened stay in memory while this Space is, so going back to one is instant. A file never changes.
  const opened = useRef(new Map<string, ArrayBuffer>());
  const read = useCallback(async (id: string) => {
    const kept = opened.current.get(id);
    if (kept) return kept;
    const buffer = await spacesClient.read(slug, id);
    opened.current.set(id, buffer);
    if (opened.current.size > 3) opened.current.delete(opened.current.keys().next().value!);
    return buffer;
  }, [slug]);

  const act = async (change: () => Promise<unknown>) => {
    try {
      await change();
      setProblem(null);
      again();
    } catch (failure) {
      setProblem(errorText(failure));
    }
  };

  const older = async () => {
    const last = files?.at(-1);
    if (!last) return;
    try {
      const list = await spacesClient.files(slug, { before: last.id });
      setFiles((now) => [...(now ?? []), ...list.files]);
      setMore(list.more);
    } catch (failure) {
      setProblem(errorText(failure));
    }
  };

  // One at a time, so a refusal stops the rest and says which file it was about.
  const add = async (chosen: File[]) => {
    const max = space?.upload?.maxFileBytes ?? 0;
    setProblem(null);
    for (const [index, file] of chosen.entries()) {
      setSending(chosen.length > 1 ? `Adding ${index + 1} of ${chosen.length}…` : `Adding ${file.name}…`);
      try {
        if (file.size > max) throw new Error(`It is larger than ${fileSize(max)}.`);
        await spacesClient.upload(slug, file.name, file);
      } catch (failure) {
        setProblem(`${file.name}: ${errorText(failure)}`);
        break;
      }
    }
    setSending(null);
    again();
  };

  const choose = (event: ChangeEvent<HTMLInputElement>) => {
    const chosen = [...(event.target.files ?? [])];
    event.target.value = "";
    void add(chosen);
  };

  // From the editor: it is in the list at once, to be used there.
  const uploadOne = async (file: File) => {
    const max = space?.upload?.maxFileBytes ?? 0;
    if (file.size > max) throw new Error(`${file.name} is larger than ${fileSize(max)}.`);
    const made = await spacesClient.upload(slug, file.name, file);
    setFiles((now) => [made, ...(now ?? [])]);
    return made;
  };

  const owner = space?.role === "owner";
  const mayDelete = (file: SpaceFile) => owner || file.mine;
  const picked = picking ? files?.filter((file) => picking.has(file.id) && mayDelete(file)) ?? [] : [];
  const pickedTables = picked.filter(({ name }) => isTable(name));
  const mayCompare = picked.length > 1 && picked.length <= MOST_COMPARED && pickedTables.length === picked.length;
  const stopPicking = () => { setPicking(null); setSure(false); };
  const tap = (file: SpaceFile) => {
    if (!picking) { setLooking({ id: file.id, name: file.name, type: file.type }); return; }
    const next = new Set(picking);
    if (!next.delete(file.id)) next.add(file.id);
    setSure(false);
    setPicking(next);
  };
  // All of them, the older ones not listed yet too.
  const readAll = async () => {
    let all = files ?? [];
    for (let next = more; next && all.length;) {
      const list = await spacesClient.files(slug, { before: all.at(-1)!.id });
      all = [...all, ...list.files];
      next = list.more && list.files.length > 0;
    }
    setFiles(all);
    setMore(false);
    return all;
  };
  const reading = useRef(false);
  const every = async () => {
    if (reading.current) return;
    reading.current = true;
    try { await readAll(); } catch (failure) { setProblem(errorText(failure)); }
    reading.current = false;
  };
  const pickAll = async () => {
    setSure(false);
    setProblem(null);
    setBusy("Finding every file…");
    try {
      setPicking(new Set((await readAll()).filter(mayDelete).map((file) => file.id)));
    } catch (failure) {
      setProblem(errorText(failure));
    }
    setBusy(null);
  };
  const deletePicked = async () => {
    const ids = picked.map((file) => file.id);
    const left: string[] = [];
    setSure(false);
    setProblem(null);
    try {
      for (let at = 0; at < ids.length; at += DELETE_AT_ONCE) {
        setBusy(ids.length > DELETE_AT_ONCE ? `Deleting ${at + 1} of ${ids.length}…` : "Deleting…");
        left.push(...await spacesClient.removeMany(slug, ids.slice(at, at + DELETE_AT_ONCE)));
      }
      if (left.length) setProblem(`${left.length === 1 ? "1 file" : `${left.length} files`} could not be deleted. Try again.`);
      setPicking(left.length ? new Set(left) : null);
    } catch (failure) {
      setProblem(errorText(failure));
    }
    setBusy(null);
    again();
  };
  const sounds: Track[] = (files ?? []).filter((file) => file.type.startsWith("audio/") && file.state !== "removed").map(({ id, name }) => ({ space: slug, id, name }));
  const shown = looking ? files?.find((file) => file.id === looking.id) : undefined;
  const back = looking ? () => setLooking(null) : settings ? () => setSettings(false) : onBack;
  const mayAdd = !!space?.upload && !space.archived;

  // A file's own menu, so the common things need not open it first.
  const save = async (file: SpaceFile) => {
    try {
      const link = document.createElement("a");
      link.href = (await spacesClient.about(slug, file.id)).url;
      link.download = file.name;
      link.click();
    } catch (failure) {
      setProblem(errorText(failure));
    }
  };
  const menuFor = (file: SpaceFile): AppAction[] => {
    const items: AppAction[] = [{ label: "Open", icon: Eye, onSelect: () => tap(file) }, { label: "Download", icon: Download, onSelect: () => void save(file) }];
    if (owner && file.state === "waiting") items.push({ label: "Approve", icon: Eye, onSelect: () => void act(() => spacesClient.setState(slug, file.id, "shown")) });
    if (owner && !ownersOnly(file) && file.state === "shown") items.push({ label: "Hide", icon: EyeOff, onSelect: () => void act(() => spacesClient.setState(slug, file.id, "hidden")) });
    if (owner && !ownersOnly(file) && file.state === "hidden") items.push({ label: "Show", icon: Eye, onSelect: () => void act(() => spacesClient.setState(slug, file.id, "shown")) });
    // The same question as for many files, asked in the bar above.
    if (mayDelete(file)) items.push({ label: "Delete", icon: Trash2, separated: true, onSelect: () => { setPicking(new Set([file.id])); setSure(true); } });
    return items;
  };

  // Files dropped anywhere on the Space. A drag passes over many things inside it, so entering and leaving are counted.
  const [over, setOver] = useState(0);
  const dropping = mayAdd && !looking && !settings && !picking && !sending;
  const carries = (event: DragEvent) => dropping && event.dataTransfer.types.includes("Files");
  const drop = {
    onDragEnter: (event: DragEvent) => { if (carries(event)) { event.preventDefault(); setOver((now) => now + 1); } },
    onDragOver: (event: DragEvent) => { if (carries(event)) event.preventDefault(); },
    onDragLeave: (event: DragEvent) => { if (carries(event)) setOver((now) => Math.max(0, now - 1)); },
    onDrop: (event: DragEvent) => { if (carries(event)) { event.preventDefault(); setOver(0); void add([...event.dataTransfer.files]); } },
  };

  const home = { label: space?.name ?? "Space", onSelect: back };
  if (making && space) return <MediaEditor space={slug} files={files ?? []} bar={bar} onUpload={uploadOne} onSaved={(made) => { setMaking(false); again(); setLooking(made); }} onNew={again} onClose={() => { setMaking(false); again(); }} />;

  return <div {...drop} className="relative flex min-h-0 flex-1 flex-col">
    {over > 0 && dropping ? <div className="pointer-events-none absolute inset-2 z-10 grid place-items-center rounded-xl border-2 border-dashed border-accent bg-background/90">
      <p className="flex items-center gap-2 text-sm font-medium"><Upload className="size-4" aria-hidden="true" />Drop to add to {space?.name}</p>
    </div> : null}
    {looking && space ? null : <AppBar slot={bar}
      crumbs={settings ? [home, { label: "Settings" }] : [{ label: "Spaces", onSelect: onBack }, { label: space?.name ?? "Space" }]}
      menu={owner && !settings ? [{ label: "Space settings", icon: Settings, onSelect: () => setSettings(true) }] : []}>
      {space && owner && !settings ? <Badge className="hidden @md:inline-flex" variant={space.door === "private" ? "secondary" : "outline"}>{DOORS[space.door].name}</Badge> : null}
      {mayAdd && !settings && !picking ? (owner ? <DropdownMenu>
        <DropdownMenuTrigger render={<Button type="button" size="xs" variant="accent" disabled={!!sending} />}><Plus aria-hidden="true" />New</DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onClick={() => chooser.current?.click()}><Upload aria-hidden="true" />Add files</DropdownMenuItem>
          <DropdownMenuItem onClick={() => { useDeck.getState().audio?.pause(); setMaking(true); }}><Clapperboard aria-hidden="true" />New video</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu> : <Button type="button" size="xs" variant="accent" disabled={!!sending} onClick={() => chooser.current?.click()}><Upload aria-hidden="true" />Add files</Button>) : null}
    </AppBar>}
    <input ref={chooser} type="file" multiple accept={owner ? undefined : ACCEPTED} className="hidden" onChange={choose} aria-hidden="true" tabIndex={-1} />
    {sending ? <p role="status" className="px-3 py-2 text-xs text-muted-foreground">{sending}</p> : null}
    {problem ? <p role="alert" className="px-3 py-2 text-sm text-destructive">{problem}</p> : null}
    {picking && !looking && !settings ? <div role="group" aria-label="Chosen files" className="flex flex-wrap items-center gap-1 border-b border-border px-3 py-2">
      <p role="status" className="min-w-0 flex-1 text-sm">{busy ?? (sure ? `Delete ${picked.length === 1 ? "1 file" : `${picked.length} files`} for good? This can't be undone.` : `${picked.length} selected`)}</p>
      {busy ? null : sure ? <>
        <Button type="button" size="xs" variant="destructive" onClick={() => void deletePicked()}>Yes, delete</Button>
        <Button type="button" size="xs" variant="ghost" onClick={() => setSure(false)}>Keep</Button>
      </> : <>
        <Button type="button" size="xs" variant="ghost" onClick={() => void pickAll()}>Select all</Button>
        {picked.length ? <Button type="button" size="xs" variant="ghost" onClick={() => setPicking(new Set())}>Clear</Button> : null}
        {mayCompare ? <Button type="button" size="xs" variant="accent" onClick={() => { const [one, ...beside] = picked; stopPicking(); setLooking({ id: one!.id, name: one!.name, type: one!.type, beside: beside.map(({ id, name }) => ({ id, name })) }); }}><Columns2 aria-hidden="true" />Compare</Button> : null}
        <Button type="button" size="xs" variant="destructive" disabled={!picked.length} onClick={() => setSure(true)}><Trash2 aria-hidden="true" />Delete</Button>
        <Button type="button" size="xs" variant="ghost" onClick={stopPicking}>Cancel</Button>
      </>}
    </div> : null}
    {!space ? (problem ? null : <div className="@container w-full space-y-4 p-4"><FilesLoading /></div>)
      : looking ? <Viewer key={looking.id} space={space} guest={guest} looking={looking} file={shown} bar={bar} read={read} onBack={back} onAct={act} sounds={sounds} files={files ?? []} onUpload={uploadOne} onFollow={({ id, name }) => setLooking({ id, name })} onMade={(made) => { again(); setLooking(made); }} onNew={again} onGone={() => setLooking(null)} onEvery={() => void every()} onText={onText} />
      : settings && owner ? <SpaceSettings space={space} onSaved={(saved) => { setSpace(saved); again(); }} />
      : <ScrollArea className="flex-1">
        <div className="@container mx-auto w-full max-w-6xl space-y-4 p-4">
          {space.archived ? <div className="flex items-center justify-between gap-2 rounded-lg bg-muted p-2">
            <p className="text-xs text-muted-foreground">This Space is archived.</p>
            {owner ? <Button type="button" size="xs" variant="outline" onClick={() => void act(() => spacesClient.restore(slug))}>Restore</Button> : null}
          </div> : null}
          {owner ? null : <p className="text-xs text-muted-foreground">By {space.owner}</p>}
          {space.welcome || space.summary ? <Markdown text={space.welcome || space.summary} /> : null}
          {space.actions.length ? <div className="flex flex-wrap gap-2">
            {space.actions.map((action) => <Button key={`${action.fileId}:${action.label}`} type="button" size="sm" variant="outline" onClick={() => setLooking({ id: action.fileId, name: action.label })}>{action.label}</Button>)}
          </div> : null}
          {space.upload && !space.archived && !owner ? <p className="text-xs text-muted-foreground">
            What you add is seen by {space.upload.seenBy === "everyone" ? "everyone who can get into this Space" : "its owner and you"}{space.upload.needsApproval ? ", once the owner approves it" : ""}.
          </p> : null}
          {space.storage?.waiting ? <p role="status" className="text-sm">{space.storage.waiting === 1 ? "1 file is" : `${space.storage.waiting} files are`} waiting for your approval.</p> : null}
          {!files ? <FilesLoading /> : null}
          {files ? <SpaceFiles files={files} more={more} onOlder={() => void older()} onEvery={() => void every()} picking={picking} busy={!!busy} mayPick={mayDelete} onPick={() => setPicking(new Set())} onTap={tap} noteFor={noteFor} menuFor={menuFor} empty={<div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-border px-4 py-12 text-center">
            <Upload className="size-6 text-muted-foreground" aria-hidden="true" />
            <p className="text-sm text-muted-foreground">{mayAdd ? "Drop files here, or choose them." : "Nothing here yet."}</p>
            {mayAdd ? <Button type="button" size="sm" variant="accent" disabled={!!sending} onClick={() => chooser.current?.click()}>Add files</Button> : null}
          </div>} /> : null}
          {space.storage ? <Storage used={space.storage.used} all={space.storage.free} /> : null}
        </div>
      </ScrollArea>}
  </div>;
}

/** How full the person's Spaces are, all of them together. */
function Storage({ used, all }: { used: number; all: number }) {
  const part = all > 0 ? Math.min(100, (used / all) * 100) : 0;
  return <div className="space-y-1.5 pt-2">
    <div className="h-1.5 overflow-hidden rounded-pill bg-muted" aria-hidden="true"><div className={`h-full rounded-pill ${part > 90 ? "bg-destructive" : "bg-accent"}`} style={{ width: `${part}%` }} /></div>
    <p className="text-xs text-muted-foreground">{fileSize(used)} of {fileSize(all)} used across your Spaces</p>
  </div>;
}

function NoPreview({ why, onDownload }: { why: string; onDownload: () => void }) {
  return <div className="flex flex-col items-center gap-3 py-8 text-center">
    <p className="text-sm text-muted-foreground">{why}</p>
    <Button type="button" size="sm" variant="outline" onClick={onDownload}><Download aria-hidden="true" />Download</Button>
  </div>;
}

type ViewerProps = {
  space: Space;
  guest: boolean;
  looking: Looking;
  /** Missing when the file is older than the ones listed. */
  file: SpaceFile | undefined;
  bar: HTMLElement | null;
  read: (id: string) => Promise<ArrayBuffer>;
  onBack: () => void;
  onAct: (change: () => Promise<unknown>) => Promise<void>;
  onGone: () => void;
  /** The sounds listed in this Space, to go through one after another. */
  sounds: Track[];
  files: readonly SpaceFile[];
  onUpload: (file: File) => Promise<SpaceFile>;
  /** The editor made a new file. */
  onMade: (file: Looking) => void;
  /** It put another file in the Space, and stays. */
  onNew: () => void;
  /** The music went on to this one. */
  onFollow: (file: Looking) => void;
  onText: (text: string) => void;
  /** Reads the older files too. */
  onEvery: () => void;
};

type Content = { url: string; type: string; text: string };

const isMedia = (type: string) => type.startsWith("audio/") || type.startsWith("video/");

/** One file, filling the panel: what it is and what can be done with it are in Orbit's bar. */
function Viewer({ space, guest, looking, file, bar, read, onBack, onAct, onGone, onText, sounds, files, onUpload, onMade, onNew, onFollow, onEvery }: ViewerProps) {
  const [content, setContent] = useState<Content>();
  const [problem, setProblem] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [editing, setEditing] = useState(false);
  const [at, setAt] = useState<{ page: number; pages: number }>();
  const setScreen = usePanelStore((state) => state.setScreen);
  const onPage = useCallback((page: number, pages: number) => setAt({ page, pages }), []);
  const owner = space.role === "owner";
  const slug = space.slug;

  // The list's own address, so opening waits for nothing. If it has ended, the players and the picture ask for another.
  const listed = useRef(file);
  useEffect(() => { listed.current = file; });
  useEffect(() => {
    let stale = false;
    let url = "";
    const open = async () => {
      const known = listed.current;
      if (known?.id === looking.id && (isMedia(known.type) || known.type.startsWith("image/"))) return { url: known.direct ?? known.url, type: known.type, text: "" };
      // Sound and video are not fetched here: the player does that, part by part.
      if (looking.type && !isMedia(looking.type)) return read(looking.id);
      const about = await spacesClient.about(slug, looking.id);
      return isMedia(about.type) ? { url: about.direct ?? about.url, type: about.type, text: "" } : read(looking.id);
    };
    open().then(
      (buffer) => {
        if (stale) return;
        if (!(buffer instanceof ArrayBuffer)) { setContent(buffer); return; }
        const type = sniff(new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 16)));
        url = URL.createObjectURL(new Blob([buffer], { type }));
        setContent({ url, type, text: type === "text/plain" ? new TextDecoder().decode(buffer) : "" });
      },
      (failure) => { if (!stale) setProblem(errorText(failure)); },
    );
    return () => { stale = true; if (url) URL.revokeObjectURL(url); };
  }, [read, slug, looking.id, looking.type]);

  const name = file?.name ?? looking.name;
  const pdf = content?.type === "application/pdf";
  const picture = !!content?.type?.startsWith("image/");
  // A workbook is a zip, so its bytes alone do not say it.
  const table = !!content && isTable(name) && (content.type === "text/plain" || (content.type === "application/octet-stream" && /\.xlsx$/i.test(name)));
  const [look, setLook] = useState<"table" | "compare" | "text">(looking.beside ? "compare" : "table");
  /** What the table on screen shows, told to Tara with the next message. */
  const [about, setAbout] = useState("");
  useEffect(() => {
    if (!owner) return;
    const shownName = plainName(name);
    const what = pdf ? `the PDF "${shownName}"${at ? `, page ${at.page} of ${at.pages},` : ""} (read it with read_pdf)`
      : picture ? `the picture "${shownName}"` : table && look !== "text" && about ? `the table "${shownName}", ${about} (only what is shown; read the file for its rows)` : `the file "${shownName}"`;
    setScreen(screenNote(slug, what, pdf && at ? `${name} · page ${at.page}` : name));
    return () => setScreen(null);
  }, [owner, slug, name, pdf, picture, at, table, look, about, setScreen]);

  const isButton = space.actions.some((action) => action.fileId === looking.id);
  const mayRemove = !!file && (owner || file.mine);
  const remove = () => void onAct(async () => {
    await spacesClient.remove(slug, looking.id);
    if (useDeck.getState().track?.id === looking.id) closeDeck();
    onGone();
  });
  const fresh = async (direct = false) => {
    const about = await spacesClient.about(slug, looking.id);
    return (direct && about.direct) || about.url;
  };
  const download = async () => {
    if (!content) return;
    const link = document.createElement("a");
    try {
      link.href = content.url.startsWith("blob:") ? content.url : await fresh();
    } catch (failure) {
      setProblem(errorText(failure));
      return;
    }
    link.download = name;
    link.click();
  };
  const retried = useRef(false);
  const [log, setLog] = useState(false);
  const menu: AppAction[] = [];
  if (content) menu.push({ label: "Download", icon: Download, onSelect: () => void download() });
  if (owner && file && (file.state === "shown" || file.state === "waiting")) menu.push({ label: "Hide", icon: EyeOff, onSelect: () => void onAct(() => spacesClient.setState(slug, file.id, "hidden")) });
  if (owner && file?.state === "shown" && !isButton && space.actions.length < 6) menu.push({ label: "Add as button", icon: SquarePlus, onSelect: () => void onAct(() => spacesClient.update(slug, { actions: [...space.actions, { kind: "file", label: buttonLabel(file.name), fileId: file.id }] })) });
  if (!guest && !owner && file && !file.mine && !reporting) menu.push({ label: "Report", icon: Flag, onSelect: () => setReporting(true) });
  if (mayRemove) menu.push({ label: "Delete", icon: Trash2, onSelect: () => setAsking(true), separated: true });

  const note = file ? [noteFor(file), file.reports ? `Reported ${file.reports}×` : null].filter(Boolean).join(" · ") : "";
  const shownContent = () => {
    if (!content) return null;
    if (isMedia(content.type)) {
      const video = content.type.startsWith("video/");
      const broken = (why: string) => <NoPreview why={why} onDownload={() => void download()} />;
      if (video) return <VideoPlayer name={name} url={content.url} fresh={fresh} broken={broken} />;
      return <SoundPlayer track={{ space: slug, id: looking.id, name }} list={sounds.some((one) => one.id === looking.id) ? sounds : [{ space: slug, id: looking.id, name }]} url={content.url} onFollow={onFollow} broken={broken} />;
    }
    if (content.type === "model/gltf-binary") return <ModelView url={content.url} name={name} broken={(why) => <NoPreview why={why} onDownload={() => void download()} />} />;
    if (content.type === "application/octet-stream") return <NoPreview why="This kind of file has no preview here." onDownload={() => void download()} />;
    if (content.type !== "text/plain") {
      // Bytes already in the page, which `next/image` cannot load.
      // eslint-disable-next-line @next/next/no-img-element
      return <img src={content.url} alt={name} onError={() => { if (!content.url.startsWith("blob:") && !retried.current) { retried.current = true; fresh().then((url) => setContent({ ...content, url }), (failure) => setProblem(errorText(failure))); } }} className="mx-auto max-w-full rounded-lg" />;
    }
    if (/\.(txt|csv|tsv|json|jsonl|ndjson|srt|vtt|log)$/i.test(name)) return <pre className="font-mono text-xs leading-relaxed break-words whitespace-pre-wrap">{content.text}</pre>;
    return <Markdown text={content.text} />;
  };

  // The editor has the whole panel, and its own Cancel and Save in the header.
  if (editing && content) return <MediaEditor space={slug} file={file ?? { id: looking.id, name, type: content.type, size: 0, by: "", mine: true, created_at: "", url: content.url }} files={files} bar={bar} onUpload={onUpload} onSaved={onMade} onNew={onNew} onClose={() => setEditing(false)} />;

  return <div className="flex min-h-0 flex-1 flex-col">
    <AppBar slot={bar} crumbs={[{ label: space.name, onSelect: onBack }, { label: name }]} menu={menu}
      views={table ? { value: look, options: content.type === "text/plain" ? [["table", "Table"], ["compare", "Compare"], ["text", "Text"]] : [["table", "Table"], ["compare", "Compare"]], onChange: (next) => { setAbout(""); setLook(next); } } : undefined}>
      {owner && file && file.state !== "shown" && !ownersOnly(file) ? <Button type="button" size="xs" variant="outline" onClick={() => void onAct(() => spacesClient.setState(slug, file.id, "shown"))}>{file.state === "waiting" ? "Approve" : file.state === "removed" ? "Restore" : "Show"}</Button> : null}
      {owner && content && isMedia(content.type) && file?.state !== "waiting" && file?.state !== "removed" ? <Button type="button" size="xs" variant="accent" onClick={() => { useDeck.getState().audio?.pause(); setEditing(true); }}><Scissors aria-hidden="true" />Edit</Button> : null}
      {pdf && owner ? <Button type="button" size="xs" variant="accent" onClick={() => onText(at ? `Explain page ${at.page} of this PDF. ` : "Explain this PDF. ")}><MessageSquare aria-hidden="true" />Ask Tara</Button> : null}
    </AppBar>
    {log ? <ExportLog space={slug} onClose={() => setLog(false)} /> : null}
    {note ? <p className="px-3 py-1 text-xs text-muted-foreground">{note}</p> : null}
    {asking ? <div className="flex items-center gap-2 px-3 py-2">
      <p className="min-w-0 flex-1 text-sm">Delete this file for good? This can&apos;t be undone.</p>
      <Button type="button" size="xs" variant="destructive" onClick={remove}>Yes, delete</Button>
      <Button type="button" size="xs" variant="ghost" onClick={() => setAsking(false)}>Keep</Button>
    </div> : null}
    {reporting ? <div className="px-3 py-2"><Report slug={slug} id={looking.id} onClose={() => setReporting(false)} /></div> : null}
    {pdf
      ? <PdfView url={content.url} name={name} onPage={onPage} />
      : table && look === "compare" ? <TableCompare first={[{ id: looking.id, name }, ...(looking.beside ?? [])]} files={files} read={read} start={looking.look} onEvery={onEvery} onAbout={setAbout} />
      : table && look === "table" ? <TableView name={name} id={looking.id} read={read} start={looking.look} onAbout={setAbout} instead={shownContent()} />
      : <ScrollArea className="flex-1">
        <div className="p-3">
          {problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : null}
          {!content && !problem ? <TextLoading label="Opening the file" /> : null}
          {shownContent()}
          {content ? <MadeIn space={slug} file={looking.id} onOpen={() => setLog(true)} /> : null}
        </div>
      </ScrollArea>}
  </div>;
}

function Report({ slug, id, onClose }: { slug: string; id: string; onClose: () => void }) {
  const [reason, setReason] = useState("");
  const [outcome, setOutcome] = useState<{ sent: boolean; message: string }>();

  const send = async (event: FormEvent) => {
    event.preventDefault();
    try {
      await spacesClient.report(slug, id, reason);
      setOutcome({ sent: true, message: "Reported. Thank you." });
    } catch (failure) {
      setOutcome({ sent: false, message: errorText(failure) });
    }
  };

  if (outcome?.sent) return <p role="status" className="text-xs text-muted-foreground">{outcome.message}</p>;
  return <form onSubmit={send} className="space-y-2">
    <Input aria-label="What is wrong with it" placeholder="What is wrong with it?" required maxLength={300} autoFocus value={reason} onChange={(event) => setReason(event.target.value)} />
    {outcome ? <p role="alert" className="text-xs text-destructive">{outcome.message}</p> : null}
    <div className="flex gap-1">
      <Button type="submit" size="xs" variant="accent" disabled={!reason.trim()}>Send report</Button>
      <Button type="button" size="xs" variant="ghost" onClick={onClose}>Cancel</Button>
    </div>
  </form>;
}
