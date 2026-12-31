"use client";

import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { ArrowDown, ArrowUp, Ellipsis, Funnel } from "lucide-react";

import { ScrollArea } from "@tara/ui/ui/scroll-area";

export type GridColumn = { name: string; width: number; numeric?: boolean; sorted?: "up" | "down"; /** Said beside the name: how many cells differ. */ note?: string; filtered?: boolean };
export type Spot = { row: number; column: number };

type Props = {
  label: string;
  columns: GridColumn[];
  count: number;
  /** The first cell of a row, which stays in sight. */
  lead: (row: number) => ReactNode;
  leadName: string;
  leadWidth: number;
  cell: (row: number, column: number) => ReactNode;
  /** The whole value, for a hover and for copying. */
  text: (row: number, column: number) => string;
  active: Spot | null;
  onActive: (spot: Spot) => void;
  onOpen: (row: number) => void;
  onSort?: (column: number) => void;
  onColumn: (column: number) => void;
  onResize: (column: number, width: number) => void;
  empty: ReactNode;
};

const HEAD = 40;
/** Rows and pixels drawn beyond the edges, so a quick scroll does not show gaps. */
const [ROWS_BEYOND, PIXELS_BEYOND] = [8, 200];
export const [NARROWEST, WIDEST] = [64, 900];

const coarse = "(pointer: coarse)";
const watchCoarse = (told: () => void) => {
  const media = window.matchMedia(coarse);
  media.addEventListener("change", told);
  return () => media.removeEventListener("change", told);
};

/** A table of any size: only the rows and columns in sight are drawn. The head and the first cell of a row stay.
 * Arrows move, Enter opens the row, Ctrl+C copies the cell. */
export function TableGrid({ label, columns, count, lead, leadName, leadWidth, cell, text, active, onActive, onOpen, onSort, onColumn, onResize, empty }: Props) {
  const id = useId();
  const height = useSyncExternalStore(watchCoarse, () => window.matchMedia(coarse).matches, () => false) ? 40 : 32;
  const area = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState({ top: 0, left: 0, height: 800, width: 1200 });
  const look = useCallback(() => {
    const at = area.current;
    // In steps, so most of the scrolling draws nothing.
    if (at) setSeen((now) => {
      const next = { top: Math.floor(at.scrollTop / 96) * 96, left: Math.floor(at.scrollLeft / 96) * 96, height: at.clientHeight, width: at.clientWidth };
      return next.top === now.top && next.left === now.left && next.height === now.height && next.width === now.width ? now : next;
    });
  }, []);
  useEffect(() => {
    if (!area.current) return;
    const watch = new ResizeObserver(look);
    watch.observe(area.current);
    return () => watch.disconnect();
  }, [look]);

  const starts = [0];
  for (const { width } of columns) starts.push(starts.at(-1)! + width);
  const all = starts.at(-1)!;
  const firstRow = Math.max(0, Math.floor(seen.top / height) - ROWS_BEYOND);
  const lastRow = Math.min(count, Math.ceil((seen.top + 96 + seen.height) / height) + ROWS_BEYOND);
  let firstColumn = 0;
  while (firstColumn < columns.length - 1 && starts[firstColumn + 1]! < seen.left - PIXELS_BEYOND) firstColumn++;
  let lastColumn = firstColumn;
  while (lastColumn < columns.length && starts[lastColumn]! < seen.left + 96 + seen.width + PIXELS_BEYOND) lastColumn++;
  const inSight = Array.from({ length: lastColumn - firstColumn }, (_, nth) => firstColumn + nth);

  const go = (row: number, column: number) => {
    const spot = { row: Math.max(0, Math.min(count - 1, row)), column: Math.max(0, Math.min(columns.length - 1, column)) };
    onActive(spot);
    const at = area.current;
    if (!at) return;
    const [top, left, right] = [spot.row * height, starts[spot.column]!, starts[spot.column + 1]!];
    if (top < at.scrollTop) at.scrollTop = top;
    else if (top + height * 2 + HEAD > at.scrollTop + at.clientHeight) at.scrollTop = top + height * 2 + HEAD - at.clientHeight;
    if (left < at.scrollLeft) at.scrollLeft = left;
    else if (right + leadWidth > at.scrollLeft + at.clientWidth) at.scrollLeft = Math.min(left, right + leadWidth - at.clientWidth);
  };
  const press = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget || !count || !columns.length) return;
    const { row, column } = active ?? { row: 0, column: 0 };
    const page = Math.max(1, Math.floor(seen.height / height) - 2);
    const far = event.ctrlKey || event.metaKey;
    if (far && event.key.toLowerCase() === "c") {
      if (active && !window.getSelection()?.toString()) void navigator.clipboard?.writeText(text(row, column)).catch(() => {});
      return;
    }
    const to: Record<string, [number, number]> = {
      ArrowDown: [far ? count : row + 1, column], ArrowUp: [far ? 0 : row - 1, column], ArrowRight: [row, far ? columns.length : column + 1], ArrowLeft: [row, far ? 0 : column - 1],
      PageDown: [row + page, column], PageUp: [row - page, column], Home: [far ? 0 : row, 0], End: [far ? count : row, columns.length],
    };
    if (event.key === "Enter") onOpen(row);
    else if (to[event.key]) go(...(active ? to[event.key]! : [0, 0] as [number, number]));
    else return;
    event.preventDefault();
  };
  const drag = (event: PointerEvent<HTMLSpanElement>, column: number) => {
    event.preventDefault();
    const handle = event.currentTarget;
    const [from, was] = [event.clientX, columns[column]!.width];
    handle.setPointerCapture(event.pointerId);
    const move = (next: globalThis.PointerEvent) => onResize(column, Math.max(NARROWEST, Math.min(WIDEST, was + next.clientX - from)));
    const stop = () => { handle.removeEventListener("pointermove", move); handle.removeEventListener("lostpointercapture", stop); };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("lostpointercapture", stop);
  };

  const wide = { width: all + leadWidth };
  const before = <span aria-hidden="true" className="shrink-0" style={{ width: starts[firstColumn] }} />;
  const leadLook = "sticky left-0 z-[1] flex shrink-0 items-center border-r border-border bg-background px-2";
  return <ScrollArea orientation="both" className="flex-1" viewportRef={area} viewportProps={{
    role: "grid", "aria-label": label, "aria-rowcount": count + 1, "aria-colcount": columns.length + 1, tabIndex: 0, onKeyDown: press, onScroll: look,
    "aria-activedescendant": active && active.row >= firstRow && active.row < lastRow && active.column >= firstColumn && active.column < lastColumn ? `${id}-${active.row}-${active.column}` : undefined,
  }}>
    <div role="row" aria-rowindex={1} className="sticky top-0 z-10 flex border-b border-border bg-background" style={{ ...wide, height: HEAD }}>
      <span role="columnheader" aria-colindex={1} className={`${leadLook} text-xs text-muted-foreground`} style={{ width: leadWidth }}>{leadName}</span>
      {before}
      {inSight.map((column) => {
        const { name, width, numeric, sorted, note, filtered } = columns[column]!;
        const Arrow = sorted === "down" ? ArrowDown : ArrowUp;
        return <span key={column} role="columnheader" aria-colindex={column + 2} aria-sort={sorted ? (sorted === "up" ? "ascending" : "descending") : undefined} className="relative flex shrink-0 items-center border-r border-border/60" style={{ width }}>
          <button type="button" title={onSort ? `${name}: sort` : name} onClick={() => (onSort ?? onColumn)(column)} className={`flex h-full min-w-0 flex-1 items-center gap-1 pl-2 text-left text-sm font-medium outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset ${numeric ? "flex-row-reverse" : ""}`}>
            <span className="truncate">{name}</span>
            {sorted ? <Arrow className="size-3.5 shrink-0 text-accent" aria-hidden="true" /> : null}
            {filtered ? <><Funnel className="size-3 shrink-0 text-accent" aria-hidden="true" /><span className="sr-only">, filtered</span></> : null}
            {note ? <span className="shrink-0 rounded-pill bg-muted px-1.5 text-xs font-normal text-muted-foreground tabular-nums">{note}</span> : null}
          </button>
          <button type="button" aria-label={`About the column ${name}`} title="Summary and filters" onClick={() => onColumn(column)} className="grid h-full w-7 shrink-0 place-items-center text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset pointer-coarse:w-10"><Ellipsis className="size-3.5" aria-hidden="true" /></button>
          <span aria-hidden="true" onPointerDown={(event) => drag(event, column)} className="absolute inset-y-0 -right-1 z-[1] w-2 cursor-col-resize touch-none hover:bg-accent/50 pointer-coarse:hidden" />
        </span>;
      })}
    </div>
    {count ? <div role="presentation" className="relative" style={{ ...wide, height: count * height }}>
      {Array.from({ length: Math.max(0, lastRow - firstRow) }, (_, nth) => firstRow + nth).map((row) => <div key={row} role="row" aria-rowindex={row + 2} className={`group/row absolute left-0 flex border-b border-border/50 ${active?.row === row ? "bg-muted" : "hover:bg-muted/60"}`} style={{ ...wide, height, top: row * height }}>
        <span role="rowheader" aria-colindex={1} className={`${leadLook} ${active?.row === row ? "bg-muted" : ""}`} style={{ width: leadWidth }}>
          <button type="button" tabIndex={-1} aria-label={`Open row ${row + 1}`} onClick={() => { onActive({ row, column: active?.column ?? 0 }); onOpen(row); }} className="absolute inset-0 outline-none hover:bg-accent/15" />
          <span className="pointer-events-none min-w-0 truncate text-xs text-muted-foreground tabular-nums">{lead(row)}</span>
        </span>
        {before}
        {inSight.map((column) => <span key={column} id={`${id}-${row}-${column}`} role="gridcell" aria-colindex={column + 2} title={text(row, column).slice(0, 600)}
          onClick={() => onActive({ row, column })} onDoubleClick={() => onOpen(row)}
          className={`flex shrink-0 cursor-default items-center overflow-hidden border-r border-border/40 px-2 text-sm leading-7 ${columns[column]!.numeric ? "justify-end tabular-nums" : ""} ${active?.row === row && active.column === column ? "ring-2 ring-ring ring-inset" : ""}`} style={{ width: columns[column]!.width }}>
          {cell(row, column)}
        </span>)}
      </div>)}
    </div> : <div className="sticky left-0 p-6 text-center text-sm text-muted-foreground" style={{ width: seen.width }}>{empty}</div>}
  </ScrollArea>;
}

/** Room for the name and for what most of the first cells hold. */
export function widthFor(name: string, cells: readonly string[]) {
  const lengths = cells.map((cell) => cell.length).sort((a, b) => a - b);
  const usual = lengths[Math.floor(lengths.length * 0.9)] ?? 0;
  return Math.round(Math.max(88, Math.min(320, Math.max(name.length * 8 + 52, usual * 7.5 + 20))));
}
