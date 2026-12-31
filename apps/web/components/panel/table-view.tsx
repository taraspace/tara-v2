"use client";

/** A table file in a Space: every row, found, filtered and ordered, with what each column holds. Beside it, the same
 * table compared with others (`table-compare.tsx`). Nothing here changes a file. */
import { useDeferredValue, useEffect, useMemo, useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Columns3, Copy, Download, EyeOff, Minus, Plus, Search, X } from "lucide-react";

import { Button } from "@tara/ui/ui/button";
import { Input } from "@tara/ui/ui/input";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { NARROWEST, TableGrid, WIDEST, widthFor, type Spot } from "@/components/panel/table-grid";
import { TextLoading } from "@/components/panel/space-loading";
import { download } from "@/lib/download";
import { find, isNumeric, readTables, summarise, writeCsv, type Filter, type Sort, type Table, type TableLook } from "@/lib/spaces/table";

export const count = (number: number) => number.toLocaleString();
const share = (part: number) => (part < 0.01 ? "<1%" : `${Math.round(part * 100)}%`);
const short = (number: number) => number.toLocaleString(undefined, { maximumFractionDigits: 4 });
/** Marked as UTF-8, or Excel shows Burmese as signs. */
export const saveCsv = (name: string, rows: readonly (readonly string[])[]) => download(name, new Blob(["\ufeff", writeCsv(rows)], { type: "text/csv" }));
export const bareName = (name: string) => name.replace(/\.[^.]+$/, "");

/** What is beside the table: over it in a narrow panel, next to it in a wide one. */
export function Side({ title, onClose, before, children }: { title: string; onClose: () => void; before?: ReactNode; children: ReactNode }) {
  return <aside aria-label={title} onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); onClose(); } }} className="absolute inset-0 z-20 flex min-h-0 flex-col bg-background @3xl:static @3xl:w-80 @3xl:shrink-0 @3xl:border-l @3xl:border-border">
    <div className="flex items-center gap-1 border-b border-border py-1 pr-1 pl-3">
      <h3 className="min-w-0 flex-1 truncate text-sm font-medium" title={title}>{title}</h3>
      {before}
      <Button type="button" size="icon-xs" variant="ghost" aria-label="Close" onClick={onClose}><X aria-hidden="true" /></Button>
    </div>
    <ScrollArea className="flex-1"><div className="space-y-4 p-3">{children}</div></ScrollArea>
  </aside>;
}

export function CopyButton({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false);
  return <Button type="button" size="xs" variant="ghost" onClick={() => void navigator.clipboard?.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1500); }, () => {})}><Copy aria-hidden="true" />{done ? "Copied" : label}</Button>;
}

export function RowSteps({ row, last, onRow }: { row: number; last: number; onRow: (row: number) => void }) {
  return <>
    <Button type="button" size="icon-xs" variant="ghost" aria-label="Previous row" disabled={row <= 0} onClick={() => onRow(row - 1)}><ChevronLeft aria-hidden="true" /></Button>
    <Button type="button" size="icon-xs" variant="ghost" aria-label="Next row" disabled={row >= last} onClick={() => onRow(row + 1)}><ChevronRight aria-hidden="true" /></Button>
  </>;
}

/** A column's name as it goes into a message: it may be someone else's writing. */
export const plainly = (name: string) => name.replace(/[[\]"\r\n]+/g, " ").slice(0, 60);

type Props = { name: string; id: string; /** How it opens, when Tara opened it. */ start?: TableLook; /** Told what is on screen, in words. */ onAbout?: (about: string) => void; read: (id: string) => Promise<ArrayBuffer>; /** Shown when there is no table in the file after all. */ instead: ReactNode };

export default function TableView({ name, id, read, start, onAbout, instead }: Props) {
  const [tables, setTables] = useState<Table[]>();
  const [sheet, setSheet] = useState(0);
  useEffect(() => {
    let stale = false;
    read(id).then((bytes) => readTables(name, bytes)).then((found) => { if (!stale) setTables(found); }, () => { if (!stale) setTables([]); });
    return () => { stale = true; };
  }, [id, name, read]);
  if (!tables) return <div className="p-3"><TextLoading label="Opening the table" /></div>;
  const table = tables[sheet];
  if (!table) return <ScrollArea className="flex-1"><div className="p-3">{instead}</div></ScrollArea>;
  return <Sheet key={sheet} table={table} name={name} start={sheet === 0 ? start : undefined} onAbout={onAbout} sheets={tables.length > 1 ? <select aria-label="Sheet" value={sheet} onChange={(event) => setSheet(Number(event.target.value))} className="h-9 max-w-40 rounded-lg border border-input bg-background px-2 text-sm pointer-coarse:h-10">
    {tables.map((each, at) => <option key={at} value={at}>{each.name}</option>)}
  </select> : null} />;
}

type Beside = { kind: "row"; row: number } | { kind: "column"; column: number } | { kind: "columns" } | null;
const SAYS: Record<Filter["is"], (value: string) => string> = { same: (value) => `is ${value || "empty"}`, has: (value) => `has “${value}”`, filled: () => "is filled", empty: () => "is empty", least: (value) => `≥ ${value}`, most: (value) => `≤ ${value}` };

function Sheet({ table, name, start, onAbout, sheets }: { table: Table; name: string; start?: TableLook; onAbout?: (about: string) => void; sheets: ReactNode }) {
  const [words, setWords] = useState(start?.words ?? "");
  const [filters, setFilters] = useState<Filter[]>(() => (start?.filters ?? []).map((filter) => ({ ...filter, column: table.columns.indexOf(filter.column) })).filter(({ column }) => column >= 0));
  const [sort, setSort] = useState<Sort>(() => { const column = table.columns.indexOf(start?.sort?.column ?? ""); return column < 0 ? null : { column, down: !!start?.sort?.down }; });
  // The core checks a CSV's columns, but not a workbook's.
  const lost = [...(start?.filters ?? []), ...(start?.sort ? [start.sort] : [])].map(({ column }) => column).filter((column) => !table.columns.includes(column));
  const [hidden, setHidden] = useState<ReadonlySet<number>>(new Set());
  const [resized, setResized] = useState<Readonly<Record<number, number>>>({});
  const [beside, setBeside] = useState<Beside>(null);
  const [active, setActive] = useState<Spot | null>(null);
  const asked = useDeferredValue(words);

  const kinds = useMemo(() => table.columns.map((title, column) => ({ numeric: isNumeric(table, column), width: widthFor(title, table.rows.slice(0, 200).map((row) => row[column]!)) })), [table]);
  const rows = useMemo(() => find(table, { words: asked, filters, sort }), [table, asked, filters, sort]);
  const about = `${rows.length} of ${table.rows.length} rows shown${filters.length ? `, filtered by ${[...new Set(filters.map(({ column }) => plainly(table.columns[column]!)))].join(", ")}` : ""}${sort ? `, sorted by ${plainly(table.columns[sort.column]!)}` : ""}`;
  useEffect(() => { onAbout?.(about); }, [about, onAbout]);
  const shown = useMemo(() => table.columns.map((_, column) => column).filter((column) => !hidden.has(column)), [table, hidden]);
  const widthOf = (column: number) => resized[column] ?? kinds[column]!.width;
  const value = (row: number, place: number) => table.rows[rows[row]!]![shown[place]!]!;
  /** Which rows there are changes, so what was chosen among them is let go. */
  const refilter = (next: Filter[]) => { setFilters(next); setActive(null); if (beside?.kind === "row") setBeside(null); };
  const reorder = (next: Sort) => { setSort(next); setActive(null); if (beside?.kind === "row") setBeside(null); };
  const hide = (column: number) => { const next = new Set(hidden); if (!next.delete(column)) next.add(column); setHidden(next); setActive(null); };
  const narrowed = rows.length !== table.rows.length;
  const save = () => saveCsv(`${bareName(name)}${narrowed ? "-filtered" : ""}.csv`, [shown.map((column) => table.columns[column]!), ...rows.map((at) => shown.map((column) => table.rows[at]![column]!))]);
  // A row left open while typing a search may no longer be there.
  const openRow = beside?.kind === "row" && beside.row < rows.length ? beside.row : null;

  return <div className="@container relative flex min-h-0 flex-1 flex-col">
    <div className="flex flex-wrap items-center gap-1 border-b border-border px-2 py-1.5">
      {sheets}
      <div className="relative min-w-40 flex-1">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <Input type="search" aria-label="Search the rows" placeholder="Search rows" value={words} onChange={(event) => { setWords(event.target.value); setActive(null); }} className="pl-9" />
      </div>
      <p role="status" className="px-1 text-xs text-muted-foreground tabular-nums">{narrowed ? `${count(rows.length)} of ${count(table.rows.length)} rows` : `${count(table.rows.length)} rows`}</p>
      <Button type="button" size="sm" variant="ghost" aria-label="Columns" title="Columns" onClick={() => setBeside(beside?.kind === "columns" ? null : { kind: "columns" })}><Columns3 aria-hidden="true" /><span className="tabular-nums">{hidden.size ? `${shown.length} of ${table.columns.length}` : table.columns.length}</span></Button>
      <Button type="button" size="sm" variant="ghost" aria-label="Download these rows as CSV" title="Download these rows as CSV" disabled={!rows.length} onClick={save}><Download aria-hidden="true" /><span className="hidden @lg:inline">{narrowed || hidden.size ? "Download these" : "Download"}</span></Button>
    </div>
    {filters.length ? <div role="group" aria-label="Filters" className="flex flex-wrap items-center gap-1 border-b border-border px-2 py-1.5">
      {filters.map((filter, at) => <Button key={`${filter.column}:${filter.is}:${filter.value}`} type="button" size="xs" variant="secondary" aria-label={`Remove the filter ${table.columns[filter.column]} ${SAYS[filter.is](filter.value)}`} onClick={() => refilter(filters.filter((_, nth) => nth !== at))}>
        <span className="max-w-64 truncate">{table.columns[filter.column]} {SAYS[filter.is](filter.value)}</span><X aria-hidden="true" />
      </Button>)}
      {filters.length > 1 ? <Button type="button" size="xs" variant="ghost" onClick={() => refilter([])}>Clear all</Button> : null}
    </div> : null}
    {lost.length ? <p role="alert" className="border-b border-border px-3 py-1.5 text-xs text-destructive">There is no column {lost.map((column) => `“${column}”`).join(", ")} here, so that part was left out.</p> : null}
    {table.total > table.rows.length ? <p className="border-b border-border px-3 py-1.5 text-xs text-muted-foreground">This file has {count(table.total)} rows; the first {count(table.rows.length)} are here.</p> : null}
    <div className="flex min-h-0 flex-1">
      <TableGrid label={name} count={rows.length} leadName="Row" leadWidth={Math.max(52, String(table.rows.length).length * 8 + 20)}
        columns={shown.map((column) => ({ name: table.columns[column]!, width: widthOf(column), numeric: kinds[column]!.numeric, sorted: sort?.column === column ? (sort.down ? "down" : "up") : undefined, filtered: filters.some((filter) => filter.column === column) }))}
        lead={(row) => count(rows[row]! + 1)} text={value}
        cell={(row, place) => value(row, place) ? <span className="truncate">{value(row, place)}</span> : <span className="text-muted-foreground/50" aria-label="empty">–</span>}
        active={active} onActive={(spot) => { setActive(spot); if (openRow !== null) setBeside({ kind: "row", row: spot.row }); }} onOpen={(row) => setBeside({ kind: "row", row })}
        onSort={(place) => { const column = shown[place]!; reorder(sort?.column !== column ? { column, down: false } : sort.down ? null : { column, down: true }); }}
        onColumn={(place) => setBeside({ kind: "column", column: shown[place]! })}
        onResize={(place, width) => setResized((now) => ({ ...now, [shown[place]!]: width }))}
        empty={table.rows.length ? <span className="space-y-2"><span className="block">No row matches.</span><Button type="button" size="sm" variant="outline" onClick={() => { setWords(""); refilter([]); }}>Show all rows</Button></span> : "This table has no rows."} />
      {openRow !== null ? <Side title={`Row ${count(rows[openRow]! + 1)}`} onClose={() => setBeside(null)} before={<>
        <CopyButton label="Copy" text={JSON.stringify(Object.fromEntries(table.columns.map((title, column) => [title, table.rows[rows[openRow]!]![column]!])), null, 2)} />
        <RowSteps row={openRow} last={rows.length - 1} onRow={(row) => { setBeside({ kind: "row", row }); setActive({ row, column: active?.column ?? 0 }); }} />
      </>}>
        <dl className="space-y-3">
          {table.columns.map((title, column) => <div key={column}>
            <dt className="text-xs break-words text-muted-foreground">{title}</dt>
            <dd className="text-sm break-words whitespace-pre-wrap">{table.rows[rows[openRow]!]![column] || <span className="text-muted-foreground/60">empty</span>}</dd>
          </div>)}
        </dl>
      </Side> : null}
      {beside?.kind === "column" ? <ColumnSide key={beside.column} table={table} column={beside.column} rows={rows} words={asked} filters={filters} sort={sort} width={widthOf(beside.column)}
        onFilters={refilter} onSort={reorder} onHide={() => { hide(beside.column); setBeside(null); }} onWidth={(width) => setResized((now) => ({ ...now, [beside.column]: width }))} onClose={() => setBeside(null)} /> : null}
      {beside?.kind === "columns" ? <Side title="Columns" onClose={() => setBeside(null)} before={hidden.size ? <Button type="button" size="xs" variant="ghost" onClick={() => { setHidden(new Set()); setActive(null); }}>Show all</Button> : null}>
        <ul>
          {table.columns.map((title, column) => <li key={column} className="flex items-center gap-1">
            <label className="flex min-h-9 min-w-0 flex-1 items-center gap-2 text-sm pointer-coarse:min-h-10"><input type="checkbox" checked={!hidden.has(column)} disabled={!hidden.has(column) && shown.length === 1} onChange={() => hide(column)} className="size-4 accent-[var(--accent)]" /><span className="truncate" title={title}>{title}</span></label>
            <Button type="button" size="xs" variant="ghost" aria-label={`Summary of ${title}`} onClick={() => setBeside({ kind: "column", column })}>Summary</Button>
          </li>)}
        </ul>
      </Side> : null}
    </div>
  </div>;
}

type ColumnProps = { table: Table; column: number; rows: number[]; words: string; filters: Filter[]; sort: Sort; width: number; onFilters: (next: Filter[]) => void; onSort: (next: Sort) => void; onHide: () => void; onWidth: (width: number) => void; onClose: () => void };

/** What a column holds among the rows shown, and the ways to narrow them by it. */
function ColumnSide({ table, column, rows, words, filters, sort, width, onFilters, onSort, onHide, onWidth, onClose }: ColumnProps) {
  const [has, setHas] = useState("");
  const [least, setLeast] = useState("");
  const [most, setMost] = useState("");
  const about = useMemo(() => summarise(table, column, rows), [table, column, rows]);
  // The values to choose from stay when one is chosen, so another can be added.
  const choices = useMemo(() => (filters.some((filter) => filter.column === column && filter.is === "same")
    ? summarise(table, column, find(table, { words, filters: filters.filter((filter) => filter.column !== column || filter.is !== "same") })) : about), [table, column, words, filters, about]);
  const title = table.columns[column]!;
  const numeric = useMemo(() => isNumeric(table, column), [table, column]);
  const on = (is: Filter["is"], value = "") => filters.some((filter) => filter.column === column && filter.is === is && filter.value === value);
  const toggle = (is: Filter["is"], value = "") => onFilters(on(is, value) ? filters.filter((filter) => !(filter.column === column && filter.is === is && filter.value === value)) : [...filters, { column, is, value }]);
  /** One of its kind: a new limit takes the place of the old. */
  const put = (...next: [Filter["is"], string][]) => onFilters([...filters.filter((filter) => filter.column !== column || !next.some(([is]) => is === filter.is)), ...next.filter(([, value]) => value.trim()).map(([is, value]) => ({ column, is, value: value.trim() }))]);
  const highest = choices.top[0]?.[1] ?? 1;
  const all = choices.filled + choices.empty;
  return <Side title={title} onClose={onClose}>
    <div className="flex flex-wrap gap-1">
      <Button type="button" size="xs" variant={sort?.column === column && !sort.down ? "secondary" : "outline"} onClick={() => onSort({ column, down: false })}><ArrowUp aria-hidden="true" />{numeric ? "Smallest first" : "A to Z"}</Button>
      <Button type="button" size="xs" variant={sort?.column === column && sort.down ? "secondary" : "outline"} onClick={() => onSort({ column, down: true })}><ArrowDown aria-hidden="true" />{numeric ? "Largest first" : "Z to A"}</Button>
      <Button type="button" size="xs" variant="outline" disabled={table.columns.length === 1} onClick={onHide}><EyeOff aria-hidden="true" />Hide</Button>
      <Button type="button" size="icon-xs" variant="outline" aria-label="Narrower" title="Narrower" disabled={width <= NARROWEST} onClick={() => onWidth(Math.max(NARROWEST, width - 60))}><Minus aria-hidden="true" /></Button>
      <Button type="button" size="icon-xs" variant="outline" aria-label="Wider" title="Wider" disabled={width >= WIDEST} onClick={() => onWidth(Math.min(WIDEST, width + 60))}><Plus aria-hidden="true" /></Button>
    </div>
    <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-sm tabular-nums">
      {([["Filled", count(about.filled)], ["Empty", count(about.empty)], ["Different values", count(about.distinct)], ...(about.numbers ? [["Smallest", short(about.numbers.least)], ["Largest", short(about.numbers.most)], ["Average", short(about.numbers.mean)], ["Middle", short(about.numbers.middle)], ["Sum", short(about.numbers.sum)]] : [])] as [string, string][]).map(([what, much]) => <div key={what}><dt className="text-xs text-muted-foreground">{what}</dt><dd>{much}</dd></div>)}
    </dl>
    <div className="space-y-2">
      <h4 className="text-xs text-muted-foreground">Show only rows where it</h4>
      <div className="flex gap-1">
        <Button type="button" size="xs" variant={on("filled") ? "secondary" : "outline"} aria-pressed={on("filled")} onClick={() => toggle("filled")}>is filled</Button>
        <Button type="button" size="xs" variant={on("empty") ? "secondary" : "outline"} aria-pressed={on("empty")} onClick={() => toggle("empty")}>is empty</Button>
      </div>
      <form className="flex gap-1" onSubmit={(event) => { event.preventDefault(); put(["has", has]); }}>
        <Input aria-label={`${title} has`} placeholder="has these words" value={has} onChange={(event) => setHas(event.target.value)} />
        <Button type="submit" size="sm" variant="outline">Filter</Button>
      </form>
      {about.numbers ? <form className="flex gap-1" onSubmit={(event) => { event.preventDefault(); put(["least", least], ["most", most]); }}>
        <Input inputMode="decimal" aria-label="At least" placeholder="from" value={least} onChange={(event) => setLeast(event.target.value)} />
        <Input inputMode="decimal" aria-label="At most" placeholder="to" value={most} onChange={(event) => setMost(event.target.value)} />
        <Button type="submit" size="sm" variant="outline">Filter</Button>
      </form> : null}
    </div>
    {choices.top.length ? <div className="space-y-1">
      <h4 className="text-xs text-muted-foreground">{choices.distinct > choices.top.length ? `The ${choices.top.length} most common values` : "Its values"}</h4>
      <ul>
        {choices.top.map(([cell, times]) => <li key={cell}>
          <button type="button" aria-pressed={on("same", cell)} onClick={() => toggle("same", cell)} className={`relative flex min-h-8 w-full items-center gap-2 overflow-hidden rounded-md px-2 text-left text-sm outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-10 ${on("same", cell) ? "ring-1 ring-accent" : ""}`}>
            <span aria-hidden="true" className="absolute inset-y-1 left-0 rounded-sm bg-accent/15" style={{ width: `${(times / highest) * 100}%` }} />
            <span className="relative min-w-0 flex-1 truncate" title={cell}>{cell}</span><span className="relative text-xs text-muted-foreground tabular-nums">{count(times)} · {share(times / all)}</span>
          </button>
        </li>)}
      </ul>
    </div> : null}
  </Side>;
}
