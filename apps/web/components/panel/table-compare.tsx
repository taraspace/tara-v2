"use client";

/** Table files of a Space side by side: which rows were added, removed or changed, and in which cells. */
import type { SpaceFile } from "@tara/sdk";
import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { Check, Download, Search, X } from "lucide-react";

import { Button } from "@tara/ui/ui/button";
import { Input } from "@tara/ui/ui/input";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { bareName, count, CopyButton, plainly, RowSteps, saveCsv, Side } from "@/components/panel/table-view";
import { TableGrid, widthFor, type Spot } from "@/components/panel/table-grid";
import { TextLoading } from "@/components/panel/space-loading";
import { errorText } from "@/lib/api";
import { arrange, when } from "@/lib/spaces/browse";
import { fileSize } from "@/lib/spaces/client";
import { compare, differences, isTable, likelyKey, MOST_COMPARED, moves, readTables, sameValue, type ComparedRow, type Table, type TableLook } from "@/lib/spaces/table";

const letter = (nth: number) => String.fromCharCode(65 + nth);
type Picked = { id: string; name: string };
type Props = {
  /** The first is what the others are compared with. */
  first: readonly Picked[];
  files: readonly SpaceFile[];
  read: (id: string) => Promise<ArrayBuffer>;
  /** Reads the older files of the Space too, so any can be found. */
  onEvery: () => void;
  /** How it opens, when Tara opened it. */
  start?: TableLook;
  /** Told what is on screen, in words. */
  onAbout?: (about: string) => void;
};

export default function TableCompare({ first, files, read, onEvery, start, onAbout }: Props) {
  const [picked, setPicked] = useState(first);
  const [choosing, setChoosing] = useState(first.length < 2);
  const [tables, setTables] = useState<Readonly<Record<string, Table>>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const missing = picked.find(({ id }) => !tables[id]);
  // One after another: several large files at once would hold up the page.
  useEffect(() => {
    if (!missing) return;
    let stale = false;
    const drop = (why: string) => {
      if (stale) return;
      setProblem(`${missing.name}: ${why}`);
      setPicked((now) => now.filter(({ id }) => id !== missing.id));
    };
    read(missing.id).then((bytes) => readTables(missing.name, bytes)).then(([table]) => {
      if (stale) return;
      if (table) setTables((now) => ({ ...now, [missing.id]: { ...table, name: missing.name } }));
      else drop("there is no table in this file.");
    }, (failure) => drop(errorText(failure)));
    return () => { stale = true; };
  }, [missing, read]);

  const ready = useMemo(() => picked.map(({ id }) => tables[id]).filter((table) => !!table), [picked, tables]);
  const choose = (next: readonly Picked[]) => { setProblem(null); setPicked(next); };
  return <div className="@container relative flex min-h-0 flex-1 flex-col">
    <div className="flex flex-wrap items-center gap-1 border-b border-border px-2 py-1.5">
      {picked.map((file, nth) => <span key={file.id} className="flex max-w-full items-center rounded-lg bg-muted pl-2">
        <span className="mr-1.5 text-xs font-semibold text-accent" aria-hidden="true">{letter(nth)}</span>
        {nth ? <button type="button" title={`${file.name}: compare the others with this one`} onClick={() => choose([file, ...picked.filter(({ id }) => id !== file.id)])} className="min-h-8 max-w-52 truncate text-sm outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-10">{file.name}</button>
          : <span className="flex min-h-8 max-w-52 items-center text-sm pointer-coarse:min-h-10" title={`${file.name}: the others are compared with this one`}><span className="truncate">{file.name}</span></span>}
        <Button type="button" size="icon-xs" variant="ghost" aria-label={`Leave out ${file.name}`} disabled={picked.length === 1} onClick={() => choose(picked.filter(({ id }) => id !== file.id))}><X aria-hidden="true" /></Button>
      </span>)}
      <Button type="button" size="xs" variant={choosing ? "secondary" : "outline"} aria-expanded={choosing} onClick={() => setChoosing(!choosing)}>{choosing ? "Done" : "Choose files"}</Button>
    </div>
    {problem ? <p role="alert" className="px-3 py-2 text-sm text-destructive">{problem}</p> : null}
    {choosing || picked.length < 2 ? <Chooser files={files} picked={picked} onEvery={onEvery} onPick={(file) => choose(picked.some(({ id }) => id === file.id) ? picked.filter(({ id }) => id !== file.id) : [...picked, file])} />
      : missing ? <div className="p-3"><TextLoading label={`Opening ${missing.name}`} /></div>
      : <Compared key={picked.map(({ id }) => id).join()} tables={ready} start={start} onAbout={onAbout} />}
  </div>;
}

function Chooser({ files, picked, onEvery, onPick }: { files: readonly SpaceFile[]; picked: readonly Picked[]; onEvery: () => void; onPick: (file: Picked) => void }) {
  const [words, setWords] = useState("");
  useEffect(() => { onEvery(); /* Once, when it opens. */ }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const found = useMemo(() => arrange(files.filter(({ name, state }) => isTable(name) && state !== "removed"), { words, kind: null, sort: "newest" }), [files, words]);
  const full = picked.length >= MOST_COMPARED;
  return <div className="flex min-h-0 flex-1 flex-col gap-2 p-3">
    <p className="text-sm text-muted-foreground">Choose up to {MOST_COMPARED} tables from this Space. The others are compared with A.</p>
    <div className="relative">
      <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
      <Input type="search" aria-label="Search the tables in this Space" placeholder="Search tables" value={words} onChange={(event) => setWords(event.target.value)} className="pl-9" />
    </div>
    <ScrollArea className="flex-1">
      <ul className="divide-y divide-border">
        {found.map((file) => {
          const nth = picked.findIndex(({ id }) => id === file.id);
          return <li key={file.id}><button type="button" aria-pressed={nth >= 0} disabled={nth < 0 ? full : picked.length === 1} onClick={() => onPick({ id: file.id, name: file.name })} className="flex min-h-12 w-full items-center gap-3 rounded-lg px-2 text-left outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:opacity-60">
            <span aria-hidden="true" className={`grid size-5 shrink-0 place-items-center rounded-md border text-xs font-semibold ${nth >= 0 ? "border-accent bg-accent text-accent-foreground" : "border-border"}`}>{nth >= 0 ? letter(nth) : null}</span>
            <span className="min-w-0 flex-1 truncate text-sm" title={file.name}>{file.name}</span>
            <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{when(file.created_at)} · {fileSize(file.size)}</span>
          </button></li>;
        })}
      </ul>
      {found.length ? null : <p role="status" className="py-8 text-center text-sm text-muted-foreground">No table matches.</p>}
    </ScrollArea>
  </div>;
}

type Only = "different" | "changed" | "added" | "removed" | "missing" | "same" | "all";
const BY_PLACE = "";

function Compared({ tables, start, onAbout }: { tables: Table[]; start?: TableLook; onAbout?: (about: string) => void }) {
  const likely = useMemo(() => likelyKey(tables), [tables]);
  const [key, setKey] = useState(() => (start?.key && tables.every(({ columns }) => columns.includes(start.key!)) ? start.key : likely));
  const [only, setOnly] = useState<Only>("different");
  const [column, setColumn] = useState<number | null>(null);
  const [tight, setTight] = useState(false);
  const [words, setWords] = useState(start?.words ?? "");
  const [active, setActive] = useState<Spot | null>(null);
  const [beside, setBeside] = useState<{ row: number } | { column: number } | null>(null);
  const [resized, setResized] = useState<Readonly<Record<number, number>>>({});
  const asked = useDeferredValue(words);
  const two = tables.length === 2;

  const found = useMemo(() => compare(tables, key), [tables, key]);
  const shared = useMemo(() => tables[0]!.columns.filter((name) => tables.every((table) => table.columns.includes(name))), [tables]);
  const valueOf = (row: ComparedRow, place: number, nth: number) => (row.at[nth]! < 0 || found.columns[place]!.at[nth]! < 0 ? null : tables[nth]!.rows[row.at[nth]!]![found.columns[place]!.at[nth]!]!);
  const rows = useMemo(() => {
    const need = asked.toLowerCase().split(/\s+/).filter(Boolean);
    return found.rows.filter((row) => {
      const gone = row.at.includes(-1);
      if (column !== null && !row.changed.includes(column)) return false;
      if (only === "different" && !gone && !row.changed.length) return false;
      if (only === "changed" && !row.changed.length) return false;
      if (only === "missing" && !gone) return false;
      if (only === "added" && row.at[0]! >= 0) return false;
      if (only === "removed" && row.at[1]! >= 0) return false;
      if (only === "same" && (gone || row.changed.length)) return false;
      if (!need.length) return true;
      const all = row.at.map((at, nth) => (at < 0 ? "" : tables[nth]!.rows[at]!.join("\n"))).join("\n").toLowerCase();
      return need.every((word) => all.includes(word));
    });
  }, [found, tables, only, column, asked]);
  const widths = useMemo(() => found.columns.map(({ name, at }) => {
    const nth = at.findIndex((place) => place >= 0);
    return widthFor(name, tables[nth]!.rows.slice(0, 200).map((row) => row[at[nth]!]!));
  }), [found, tables]);
  // The columns that differ come first, those with most differences before the others.
  const shown = useMemo(() => {
    // The key stands at the start of every row already.
    const every = found.columns.map((_, place) => place);
    const places = every.length > 1 ? every.filter((place) => found.columns[place]!.name !== key) : every;
    const differ = places.filter((place) => found.columns[place]!.changed || found.columns[place]!.at.includes(-1)).sort((a, b) => found.columns[b]!.changed - found.columns[a]!.changed);
    return tight ? (differ.length ? differ : places) : [...differ, ...places.filter((place) => !differ.includes(place))];
  }, [found, tight, key]);

  const again = () => { setActive(null); setBeside(null); };
  const added = found.rows.reduce((sum, row) => sum + (row.at[0]! < 0 ? 1 : 0), 0);
  const changedRows = found.rows.reduce((sum, row) => sum + (row.changed.length ? 1 : 0), 0);
  const views: [Only, string, number][] = [["different", "All differences", found.rows.length - found.same], ["changed", "Changed", changedRows], ...(two ? [["added", "Added", added], ["removed", "Removed", found.missing - added]] : [["missing", "Missing somewhere", found.missing]]) as [Only, string, number][], ["same", "Same", found.same], ["all", "Every row", found.rows.length]];
  const lacking = found.columns.filter(({ at }) => at.includes(-1));
  const changedColumns = found.columns.map((each, place) => ({ ...each, place })).filter(({ changed }) => changed).sort((a, b) => b.changed - a.changed);

  const about = `compared with ${tables.slice(1).map(({ name }) => `"${plainly(name)}"`).join(", ")} by ${key === null ? "row order" : `the column ${plainly(key)}`}: ${found.same} rows the same, ${changedRows} changed, ${two ? `${added} added, ${found.missing - added} removed` : `${found.missing} missing from a file`}${changedColumns.length ? `; changes in ${changedColumns.slice(0, 8).map(({ name, changed }) => `${plainly(name)} (${changed})`).join(", ")}` : ""}`;
  useEffect(() => { onAbout?.(about); }, [about, onAbout]);

  const stateOf = (row: ComparedRow) => {
    if (row.at.includes(-1)) return two ? (row.at[0]! < 0 ? "Added" : "Removed") : `Not in ${row.at.flatMap((at, nth) => (at < 0 ? [letter(nth)] : [])).join(", ")}`;
    return row.changed.length ? "Changed" : "Same";
  };
  const text = (at: number, place: number) => {
    const row = rows[at]!;
    const values = tables.map((_, nth) => valueOf(row, shown[place]!, nth));
    if (row.changed.includes(shown[place]!)) return values.map((value, nth) => (value === null ? null : `${letter(nth)}: ${value || "empty"}`)).filter(Boolean).join("\n");
    return values.find((value) => value !== null) ?? "";
  };
  const cell = (at: number, place: number) => {
    const row = rows[at]!;
    const real = shown[place]!;
    const values = tables.map((_, nth) => valueOf(row, real, nth));
    if (!row.changed.includes(real)) {
      const value = values.find((each) => each !== null);
      return value ? <span className={`truncate ${row.changed.length ? "text-muted-foreground" : ""}`}>{value}</span> : <span className="text-muted-foreground/50" aria-label="empty">–</span>;
    }
    if (two) return <span className="flex min-w-0 items-center gap-1.5">
      <del className="min-w-6 shrink truncate rounded-sm bg-destructive/10 px-1 text-muted-foreground">{values[0] || "empty"}</del>
      <ins className="min-w-6 shrink truncate rounded-sm bg-accent/20 px-1 font-medium no-underline">{values[1] || "empty"}</ins>
    </span>;
    return <span className="flex min-w-0 items-center gap-1.5">{values.map((value, nth) => (value === null ? null : <span key={nth} className={`min-w-8 shrink truncate rounded-sm px-1 ${values[0] !== null && !sameValue(values[0]!, value) ? "bg-accent/20 font-medium" : "text-muted-foreground"}`}><span className="text-xs opacity-70">{letter(nth)}</span> {value || "empty"}</span>))}</span>;
  };
  const openRow = beside && "row" in beside && beside.row < rows.length ? rows[beside.row]! : null;
  const openColumn = beside && "column" in beside ? beside.column : null;

  return <>
    <div className="flex flex-wrap items-center gap-1 border-b border-border px-2 py-1.5">
      <label className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">Match by
        <select value={key ?? BY_PLACE} onChange={(event) => { setKey(event.target.value === BY_PLACE ? null : event.target.value); setColumn(null); again(); }} className="h-8 max-w-44 rounded-lg border border-input bg-background px-2 text-sm text-foreground pointer-coarse:h-10">
          <option value={BY_PLACE}>their order in the file</option>
          {shared.map((name) => <option key={name} value={name}>{name}</option>)}
        </select>
      </label>
      <div className="relative min-w-36 flex-1 basis-36">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <Input type="search" aria-label="Search the compared rows" placeholder="Search rows" value={words} onChange={(event) => { setWords(event.target.value); again(); }} className="pl-9" />
      </div>
      <Button type="button" size="xs" variant={tight ? "secondary" : "outline"} aria-pressed={tight} aria-label="Only columns that differ" onClick={() => { setTight(!tight); setActive(null); }}>{tight ? <Check aria-hidden="true" /> : null}<span className="@2xl:hidden">Differing</span><span className="hidden @2xl:inline">Only columns that differ</span></Button>
      <Button type="button" size="xs" variant="outline" aria-label="Download the differences as CSV" title="Download the differences as CSV" disabled={found.same === found.rows.length} onClick={() => saveCsv(`${bareName(tables[0]!.name)}-differences.csv`, differences(tables, found))}><Download aria-hidden="true" /><span className="hidden @2xl:inline">Differences</span></Button>
    </div>
    <div className="flex flex-wrap items-center gap-1 border-b border-border px-2 py-1.5">
      <select aria-label="Which rows" value={only} onChange={(event) => { setOnly(event.target.value as Only); setColumn(null); again(); }} className="h-8 min-w-0 flex-1 rounded-lg border border-input bg-background px-2 text-sm @2xl:hidden pointer-coarse:h-10">
        {views.map(([id, label, many]) => <option key={id} value={id}>{label} ({count(many)})</option>)}
      </select>
      <div role="group" aria-label="Which rows" className="hidden flex-wrap gap-1 @2xl:flex">
        {views.map(([id, label, many]) => <Button key={id} type="button" size="xs" variant={only === id ? "secondary" : "ghost"} aria-pressed={only === id} onClick={() => { setOnly(id); setColumn(null); again(); }}>{label}<span className="text-muted-foreground tabular-nums">{count(many)}</span></Button>)}
      </div>
      {changedColumns.length ? <div role="group" aria-label="Columns with changes" className="flex flex-wrap items-center gap-1 @3xl:ml-auto">
        {changedColumns.slice(0, 5).map(({ name, place, changed }) => <Button key={place} type="button" size="xs" variant={column === place ? "secondary" : "outline"} aria-pressed={column === place} title={`Only rows where ${name} changed`} onClick={() => { setColumn(column === place ? null : place); setOnly("different"); setActive(null); setBeside(column === place ? null : { column: place }); }}><span className="max-w-40 truncate">{name}</span><span className="text-muted-foreground tabular-nums">{count(changed)}</span></Button>)}
      </div> : null}
    </div>
    {found.repeated || lacking.length || !likely || (two && found.missing === found.rows.length) ? <div className="space-y-0.5 border-b border-border px-3 py-1.5 text-xs text-muted-foreground">
      {key === null && !likely ? <p>No column names every row the same way in all files, so rows are matched by their order. Choose a column above if one does.</p> : null}
      {found.repeated ? <p>{count(found.repeated)} {found.repeated === 1 ? "row repeats" : "rows repeat"} a value of “{key}” and {found.repeated === 1 ? "is" : "are"} matched in turn.</p> : null}
      {lacking.length ? <p>Not in every file: {lacking.slice(0, 8).map(({ name, at }) => `${name} (only ${at.flatMap((place, nth) => (place < 0 ? [] : [letter(nth)])).join(", ")})`).join(", ")}{lacking.length > 8 ? ` and ${lacking.length - 8} more columns` : ""}.</p> : null}
    </div> : null}
    {tables.some((table) => table.total > table.rows.length) ? <p className="border-b border-border px-3 py-1.5 text-xs text-muted-foreground">Only the first {count(Math.max(...tables.map((table) => table.rows.length)))} rows of the largest file are compared.</p> : null}
    <div className="flex min-h-0 flex-1">
      <TableGrid label={`${tables.map(({ name }) => name).join(" and ")} compared`} count={rows.length} leadName={key ?? "Row"} leadWidth={148}
        columns={shown.map((place) => ({ name: found.columns[place]!.name, width: resized[place] ?? (found.columns[place]!.changed ? Math.min(640, Math.max(200, widths[place]! * tables.length)) : widths[place]!), note: found.columns[place]!.changed ? count(found.columns[place]!.changed) : undefined }))}
        lead={(at) => { const state = stateOf(rows[at]!); return <span className="block leading-tight"><span className={`mr-1.5 font-medium ${state === "Removed" || state.startsWith("Not") ? "text-destructive" : state === "Same" ? "" : "text-accent"}`}>{state}</span>{rows[at]!.key}</span>; }}
        text={text} cell={cell} active={active} onActive={(spot) => { setActive(spot); if (openRow) setBeside({ row: spot.row }); }} onOpen={(row) => setBeside({ row })}
        onColumn={(place) => setBeside({ column: shown[place]! })} onResize={(place, width) => setResized((now) => ({ ...now, [shown[place]!]: width }))}
        empty={found.same === found.rows.length && only !== "same" ? "These files hold the same rows." : "No row matches."} />
      {openRow && beside && "row" in beside ? <Side title={`${stateOf(openRow)} · ${openRow.key}`} onClose={() => setBeside(null)} before={<RowSteps row={beside.row} last={rows.length - 1} onRow={(row) => { setBeside({ row }); setActive({ row, column: active?.column ?? 0 }); }} />}>
        <dl className="space-y-3">
          {shown.map((place) => <div key={place}>
            <dt className="text-xs break-words text-muted-foreground">{found.columns[place]!.name}</dt>
            {openRow.changed.includes(place) || openRow.at.includes(-1) ? tables.map((_, nth) => {
              const value = valueOf(openRow, place, nth);
              return value === null ? null : <dd key={nth} className={`mt-0.5 flex gap-2 rounded-md px-1.5 text-sm ${openRow.changed.includes(place) ? "bg-accent/10" : ""}`}><span className="text-xs leading-5 font-semibold text-accent">{letter(nth)}</span><span className="min-w-0 break-words whitespace-pre-wrap">{value || <span className="text-muted-foreground/60">empty</span>}</span></dd>;
            }) : <dd className="text-sm break-words whitespace-pre-wrap">{tables.map((_, nth) => valueOf(openRow, place, nth)).find((value) => value !== null) || <span className="text-muted-foreground/60">empty</span>}</dd>}
          </div>)}
        </dl>
      </Side> : null}
      {openColumn !== null ? <Side title={found.columns[openColumn]!.name} onClose={() => setBeside(null)}>
        <p className="text-sm">{found.columns[openColumn]!.changed ? `Differs in ${count(found.columns[openColumn]!.changed)} of ${count(found.rows.length)} rows.` : found.columns[openColumn]!.at.includes(-1) ? "Not in every file, so there is nothing to compare." : "The same in every row the files share."}</p>
        {tables.slice(1).map((other, index) => {
          const pair = moves(tables, found, openColumn, index + 1);
          return pair.length ? <div key={index} className="space-y-1">
            <h4 className="text-xs text-muted-foreground">Most common changes{two ? "" : `, A to ${letter(index + 1)}`}</h4>
            <ul className="space-y-1">{pair.map(({ from, to, rows: many }) => <li key={`${from}\n${to}`} className="flex items-start gap-2 text-sm"><span className="min-w-0 flex-1 break-words"><span className="text-muted-foreground">{from.slice(0, 120) || "empty"}</span> → <span className="font-medium">{to.slice(0, 120) || "empty"}</span></span><span className="text-xs leading-5 text-muted-foreground tabular-nums">{count(many)}</span></li>)}</ul>
            <CopyButton label="Copy" text={pair.map(({ from, to, rows: many }) => `${from}\t${to}\t${many}`).join("\n")} />
          </div> : null;
        })}
      </Side> : null}
    </div>
  </>;
}
