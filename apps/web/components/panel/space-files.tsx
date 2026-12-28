"use client";

import type { SpaceFile } from "@tara/sdk";
import { useEffect, useEffectEvent, useMemo, useState, type ReactNode } from "react";
import { ArrowUpDown, Box, Check, Ellipsis, File as AnyFile, FileText, Film, Image as Picture, LayoutGrid, List, Music, Search, X, type LucideIcon } from "lucide-react";

import type { AppAction } from "@/components/panel/app-bar";
import { fileSize } from "@/lib/spaces/client";
import { arrange, kindOf, kindsIn, SORTS, when, type FileKind, type FileLook, type FileSort } from "@/lib/spaces/browse";
import { Button } from "@tara/ui/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@tara/ui/ui/dropdown-menu";
import { Input } from "@tara/ui/ui/input";

const ICONS: Record<FileKind, LucideIcon> = { picture: Picture, video: Film, sound: Music, document: FileText, model: Box, other: AnyFile };

/** A photo's small preview, or the sign of what the file is. */
export function Thumb({ file, faded = false, className = "" }: { file: SpaceFile; faded?: boolean; className?: string }) {
  const kind = kindOf(file), Icon = ICONS[kind];
  return <span className={`grid place-items-center overflow-hidden bg-muted text-muted-foreground ${className}`}>
    {kind === "picture"
      // A short-lived address on the core, which `next/image` would only copy and outlive.
      // eslint-disable-next-line @next/next/no-img-element
      ? <img src={`${file.url}&small=1`} alt="" loading="lazy" decoding="async" className={`size-full object-cover ${faded ? "opacity-50" : ""}`} />
      : <Icon className="size-2/5 max-h-10 min-h-4 max-w-10 min-w-4" aria-hidden="true" />}
  </span>;
}

function Tick({ on }: { on: boolean }) {
  return <span aria-hidden="true" className={`grid size-5 shrink-0 place-items-center rounded-pill border ${on ? "border-accent bg-accent text-accent-foreground" : "border-border bg-background/85"}`}>
    {on ? <Check className="size-3.5" /> : null}
  </span>;
}

function FileMenu({ name, items }: { name: string; items: AppAction[] }) {
  return <DropdownMenu>
    <DropdownMenuTrigger render={<Button type="button" variant="ghost" size="icon-xs" aria-label={`Actions for ${name}`} title="Actions" />}><Ellipsis aria-hidden="true" /></DropdownMenuTrigger>
    <DropdownMenuContent align="end">
      {items.map(({ label, icon: Icon, onSelect, separated }) => <span key={label} className="contents">
        {separated ? <DropdownMenuSeparator /> : null}
        <DropdownMenuItem onClick={onSelect}><Icon aria-hidden="true" />{label}</DropdownMenuItem>
      </span>)}
    </DropdownMenuContent>
  </DropdownMenu>;
}

const LOOK = "tara.spaces.look";
const savedLook = (): FileLook => { try { return localStorage.getItem(LOOK) === "list" ? "list" : "grid"; } catch { return "grid"; } };

type Props = {
  files: SpaceFile[];
  /** There are older files that are not here yet. */
  more: boolean;
  onOlder: () => void;
  /** Reads all of them, for a search that must not miss one. */
  onEvery: () => void;
  picking: ReadonlySet<string> | null;
  busy: boolean;
  mayPick: (file: SpaceFile) => boolean;
  onPick: () => void;
  onTap: (file: SpaceFile) => void;
  noteFor: (file: SpaceFile) => string | null;
  menuFor: (file: SpaceFile) => AppAction[];
  empty: ReactNode;
};

/** A Space's files the way people know them from a drive: search, kinds, order, as a grid or a list. */
export function SpaceFiles({ files, more, onOlder, onEvery, picking, busy, mayPick, onPick, onTap, noteFor, menuFor, empty }: Props) {
  const [words, setWords] = useState("");
  const [kind, setKind] = useState<FileKind | null>(null);
  const [sort, setSort] = useState<FileSort>("newest");
  const [look, setLook] = useState<FileLook>(savedLook);
  const kinds = useMemo(() => kindsIn(files), [files]);
  const only = kinds.some(([each]) => each === kind) ? kind : null;
  const shown = useMemo(() => arrange(files, { words, kind: only, sort }), [files, words, only, sort]);
  // The list starts, and starts over after a change, with the newest hundred. Anything but "newest first" needs the rest.
  const needsAll = more && (!!words || !!only || sort !== "newest");
  const every = useEffectEvent(onEvery);
  useEffect(() => { if (needsAll) every(); }, [needsAll]);
  const changeLook = () => {
    const next = look === "grid" ? "list" : "grid";
    setLook(next);
    try { localStorage.setItem(LOOK, next); } catch { /* It is only not remembered. */ }
  };

  if (!files.length) return empty;
  const held = (file: SpaceFile) => ({
    onClick: () => onTap(file),
    "aria-pressed": picking ? picking.has(file.id) : undefined,
    disabled: !!picking && (busy || !mayPick(file)),
  });

  return <section aria-label="Files" className="space-y-3">
    <div className="flex items-center gap-1">
      <div className="relative min-w-0 flex-1">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <Input type="search" aria-label="Search the files in this Space" placeholder="Search files" value={words} onChange={(event) => setWords(event.target.value)} className="pr-10 pl-9 [&::-webkit-search-cancel-button]:hidden" />
        {words ? <Button type="button" variant="ghost" size="icon-xs" className="absolute top-1/2 right-1 -translate-y-1/2" aria-label="Clear the search" onClick={() => setWords("")}><X aria-hidden="true" /></Button> : null}
      </div>
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button type="button" variant="ghost" size="sm" aria-label={`Order: ${SORTS.find(([id]) => id === sort)![1]}`} title="Order" />}>
          <ArrowUpDown aria-hidden="true" /><span className="hidden @md:inline">{SORTS.find(([id]) => id === sort)![1]}</span>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {SORTS.map(([id, label]) => <DropdownMenuItem key={id} onClick={() => setSort(id)}><Check className={sort === id ? "" : "invisible"} aria-hidden="true" />{label}{sort === id ? <span className="sr-only"> (now)</span> : null}</DropdownMenuItem>)}
        </DropdownMenuContent>
      </DropdownMenu>
      <Button type="button" variant="ghost" size="icon-sm" aria-label={look === "grid" ? "Show as a list" : "Show as a grid"} title={look === "grid" ? "List" : "Grid"} onClick={changeLook}>{look === "grid" ? <List aria-hidden="true" /> : <LayoutGrid aria-hidden="true" />}</Button>
    </div>

    <div className="flex items-start gap-1">
      {kinds.length > 1 ? <div role="group" aria-label="Kind of file" className="flex min-w-0 flex-1 flex-wrap gap-1">
        <Button type="button" size="xs" variant={only ? "ghost" : "secondary"} aria-pressed={!only} onClick={() => setKind(null)}>All</Button>
        {kinds.map(([id, label]) => <Button key={id} type="button" size="xs" variant={only === id ? "secondary" : "ghost"} aria-pressed={only === id} onClick={() => setKind(id)}>{label}</Button>)}
      </div> : null}
      {!picking && files.some(mayPick) ? <Button type="button" size="xs" variant="ghost" className="ml-auto" onClick={onPick}><Check aria-hidden="true" />Select</Button> : null}
    </div>

    {shown.length === 0 ? <div className="space-y-2 py-8 text-center">
      <p role="status" className="text-sm text-muted-foreground">No file matches{words ? ` “${words}”` : ""}.</p>
      <Button type="button" size="sm" variant="outline" onClick={() => { setWords(""); setKind(null); }}>Show all files</Button>
    </div> : null}

    {look === "grid" ? <ul className="grid grid-cols-2 gap-3 @lg:grid-cols-3 @3xl:grid-cols-4 @5xl:grid-cols-5">
      {shown.map((file) => <li key={file.id} className={`group relative overflow-hidden rounded-xl border bg-card transition-colors hover:border-accent/60 ${picking?.has(file.id) ? "border-accent ring-1 ring-accent" : "border-border"}`}>
        <button type="button" {...held(file)} className="block w-full text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:opacity-50">
          <Thumb file={file} faded={!!noteFor(file)} className="aspect-[4/3] w-full" />
          <span className="block py-2 pr-10 pl-3">
            <span className="block truncate text-sm font-medium" title={file.name}>{file.name}</span>
            <span className="block truncate text-xs text-muted-foreground">{noteFor(file) ?? `${when(file.created_at)} · ${fileSize(file.size)}`}</span>
          </span>
        </button>
        {picking ? (mayPick(file) ? <span className="pointer-events-none absolute top-2 right-2"><Tick on={picking.has(file.id)} /></span> : null)
          : <span className="absolute right-1 bottom-2"><FileMenu name={file.name} items={menuFor(file)} /></span>}
      </li>)}
    </ul> : <ul className="divide-y divide-border">
      {shown.map((file) => <li key={file.id} className={`flex items-center gap-1 transition-colors hover:bg-muted/60 ${picking?.has(file.id) ? "bg-muted" : ""}`}>
        <button type="button" {...held(file)} className="flex min-h-12 min-w-0 flex-1 items-center gap-3 rounded-lg px-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50">
          {picking && mayPick(file) ? <Tick on={picking.has(file.id)} /> : null}
          <Thumb file={file} faded={!!noteFor(file)} className="size-9 shrink-0 rounded-md" />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium" title={file.name}>{file.name}</span>
            <span className="block truncate text-xs text-muted-foreground @lg:hidden">{noteFor(file) ?? `${when(file.created_at)} · ${fileSize(file.size)}`}</span>
          </span>
          <span className="hidden w-24 shrink-0 truncate text-xs text-muted-foreground @lg:block">{noteFor(file) ?? when(file.created_at)}</span>
          <span className="hidden w-16 shrink-0 text-right text-xs text-muted-foreground tabular-nums @lg:block">{fileSize(file.size)}</span>
        </button>
        {picking ? null : <FileMenu name={file.name} items={menuFor(file)} />}
      </li>)}
    </ul>}
    {more ? <Button type="button" size="sm" variant="ghost" onClick={onOlder}>Show older</Button> : null}
  </section>;
}
