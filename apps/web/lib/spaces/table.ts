/** Tables kept in a Space: reading one whole, looking through it, and telling several apart. No screen in here. */
import { readCsv, readXlsx, type Sheet } from "@/lib/chat/table";

export type Table = { name: string; columns: string[]; /** Every row has a cell for every column. */ rows: string[][]; /** Rows in the file, which may be more than are kept. */ total: number };

export const LIMITS = { rows: 200_000, columns: 200 };
/** Files told apart at once: all of them are held in memory. */
export const MOST_COMPARED = 6;

export const isTable = (name: string) => /\.(csv|tsv|xlsx|json|jsonl|ndjson)$/i.test(name);

/** Every column gets a name of its own, and every row all its cells. */
function build(name: string, header: string[], rows: string[][], total: number): Table {
  const width = rows.reduce((most, row) => Math.max(most, row.length), header.length);
  const taken = new Set<string>();
  const columns = Array.from({ length: width }, (_, at) => {
    const wanted = header[at]?.trim() || `Column ${at + 1}`;
    let named = wanted;
    for (let next = 2; taken.has(named); next++) named = `${wanted} (${next})`;
    taken.add(named);
    return named;
  });
  for (const row of rows) while (row.length < width) row.push("");
  return { name, columns, rows, total };
}

const fromSheet = ({ name, rows, total }: Sheet) => build(name, rows[0] ?? [], rows.slice(1), Math.max(0, total - 1));

const written = (value: unknown) => (value === null || value === undefined ? "" : typeof value === "object" ? JSON.stringify(value) : String(value));

/** A list of objects, or one object a line. Anything else is not a table. */
function fromJson(text: string, name: string): Table | null {
  let found: unknown;
  try {
    found = JSON.parse(text);
  } catch {
    try { found = text.split("\n").filter((line) => line.trim()).map((line) => JSON.parse(line) as unknown); } catch { return null; }
  }
  if (!Array.isArray(found) || !found.length || !found.every((row) => row && typeof row === "object" && !Array.isArray(row))) return null;
  const list = found as Record<string, unknown>[];
  const kept = list.slice(0, LIMITS.rows);
  const names = new Set<string>();
  for (const row of kept) for (const key of Object.keys(row)) if (names.size < LIMITS.columns) names.add(key);
  const columns = [...names];
  return build(name, columns, kept.map((row) => columns.map((key) => written(row[key]))), list.length);
}

/** The tables in a file: one, or one for every sheet of a workbook. Empty when it holds none. */
export async function readTables(name: string, bytes: ArrayBuffer): Promise<Table[]> {
  if (/\.xlsx$/i.test(name)) return (await readXlsx(new Uint8Array(bytes), LIMITS)).map(fromSheet).filter((table) => table.columns.length);
  const text = new TextDecoder().decode(bytes);
  if (/\.(json|jsonl|ndjson)$/i.test(name)) return [fromJson(text, name)].filter((table) => table !== null);
  return [fromSheet(readCsv(text, name, LIMITS))].filter((table) => table.columns.length);
}

/** "12.50" is a number; "007" and "1,5" are not: they may be codes, and are never changed or treated as equal to 7. */
const NUMBER = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:e[+-]?\d+)?$/i;
export const asNumber = (text: string) => { const bare = text.trim(); return NUMBER.test(bare) ? Number(bare) : null; };

/** Whether every filled cell is a number, looking at the first few hundred. */
export function isNumeric(table: Table, column: number): boolean {
  let seen = 0;
  for (const row of table.rows) {
    if (!row[column]!.trim()) continue;
    if (asNumber(row[column]!) === null) return false;
    if (++seen === 300) break;
  }
  return seen > 0;
}

export type Filter = { column: number; is: "same" | "has" | "filled" | "empty" | "least" | "most"; value: string };
export type Sort = { column: number; down: boolean } | null;

/** What a table opens on when Tara opens it (`show_table`), with columns by name. */
export type TableLook = { key?: string; words?: string; filters?: { column: string; is: Filter["is"]; value: string }[]; sort?: { column: string; down: boolean } };
export type Shown = { space: string; files: { id: string; name: string }[]; look: TableLook };

const IS: readonly string[] = ["same", "has", "filled", "empty", "least", "most"] satisfies Filter["is"][];
const isText = (value: unknown): value is string => typeof value === "string";

/** Reads `table:{...}`, which the core has checked. Null when it is cut short or from a newer server. */
export function readShown(id: string): Shown | null {
  try {
    const { space, files, key, words, filters, sort } = JSON.parse(id.slice("table:".length)) as Record<string, unknown>;
    if (!isText(space) || !Array.isArray(files) || !files.length || files.length > MOST_COMPARED) return null;
    if (!files.every((file: Record<string, unknown> | null) => isText(file?.id) && isText(file?.name))) return null;
    const asked = Array.isArray(filters) ? (filters as Record<string, unknown>[]).filter((one) => isText(one?.column) && isText(one.is) && IS.includes(one.is)) : [];
    const order = sort as Record<string, unknown> | undefined;
    return {
      space, files: (files as { id: string; name: string }[]).map(({ id: file, name }) => ({ id: file, name })),
      look: {
        ...(isText(key) ? { key } : {}), ...(isText(words) ? { words } : {}),
        ...(asked.length ? { filters: asked.map(({ column, is, value }) => ({ column: String(column), is: is as Filter["is"], value: isText(value) ? value : "" })) } : {}),
        ...(isText(order?.column) ? { sort: { column: order.column, down: order.down === true } } : {}),
      },
    };
  } catch {
    return null;
  }
}

const passes = (cell: string, { is, value }: Filter) => {
  if (is === "same") return cell === value;
  if (is === "has") return cell.toLowerCase().includes(value.toLowerCase());
  if (is === "empty") return !cell.trim();
  if (is === "filled") return !!cell.trim();
  const [number, limit] = [asNumber(cell), asNumber(value)];
  if (number === null || limit === null) return false;
  return is === "least" ? number >= limit : number <= limit;
};

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** The rows to show, as places in `table.rows`. Several values asked for in one column mean any of them; the rest must all hold. */
export function find(table: Table, { words = "", filters = [], sort = null }: { words?: string; filters?: readonly Filter[]; sort?: Sort }): number[] {
  const asked = words.toLowerCase().split(/\s+/).filter(Boolean);
  const values = new Map<number, Set<string>>();
  for (const { column, is, value } of filters) if (is === "same") values.set(column, (values.get(column) ?? new Set()).add(value));
  const others = filters.filter(({ is }) => is !== "same");
  const found: number[] = [];
  table.rows.forEach((row, at) => {
    for (const [column, allowed] of values) if (!allowed.has(row[column]!)) return;
    if (!others.every((filter) => passes(row[filter.column]!, filter))) return;
    if (asked.length) {
      const all = row.join("\n").toLowerCase();
      if (!asked.every((word) => all.includes(word))) return;
    }
    found.push(at);
  });
  if (!sort) return found;
  const { column, down } = sort;
  const numeric = isNumeric(table, column);
  const keys = new Map(found.map((at) => [at, numeric ? asNumber(table.rows[at]![column]!) : table.rows[at]![column]!.trim() || null]));
  // Empty cells last, whichever way it goes.
  return found.sort((a, b) => {
    const [one, two] = [keys.get(a)!, keys.get(b)!];
    if (one === null || two === null) return one === two ? a - b : one === null ? 1 : -1;
    const order = typeof one === "number" && typeof two === "number" ? one - two : collator.compare(String(one), String(two));
    return (down ? -order : order) || a - b;
  });
}

export type Summary = { filled: number; empty: number; distinct: number; top: [string, number][]; numbers: { least: number; most: number; mean: number; middle: number; sum: number } | null };

/** What a column holds, over the rows given. */
export function summarise(table: Table, column: number, rows: readonly number[]): Summary {
  const counts = new Map<string, number>();
  const numbers: number[] = [];
  let empty = 0;
  for (const at of rows) {
    const cell = table.rows[at]![column]!;
    if (!cell.trim()) { empty++; continue; }
    counts.set(cell, (counts.get(cell) ?? 0) + 1);
    const number = asNumber(cell);
    if (number !== null) numbers.push(number);
  }
  const filled = rows.length - empty;
  numbers.sort((a, b) => a - b);
  const sum = numbers.reduce((all, number) => all + number, 0);
  const half = numbers.length >> 1;
  return {
    filled, empty, distinct: counts.size,
    top: [...counts].sort((a, b) => b[1] - a[1] || collator.compare(a[0], b[0])).slice(0, 12),
    numbers: filled > 0 && numbers.length === filled
      ? { least: numbers[0]!, most: numbers.at(-1)!, mean: sum / numbers.length, middle: numbers.length % 2 ? numbers[half]! : (numbers[half - 1]! + numbers[half]!) / 2, sum }
      : null,
  };
}

/** The same value, also when one file writes 1.0 and the other 1. */
export const sameValue = (a: string, b: string) => {
  if (a === b || a.trim() === b.trim()) return true;
  const one = asNumber(a);
  return one !== null && one === asNumber(b);
};

export type ComparedColumn = { name: string; /** Its place in each file; -1 where the file has no such column. */ at: number[]; /** Rows whose cells here are not all alike. */ changed: number };
export type ComparedRow = { key: string; /** Its place in each file; -1 where it is missing. */ at: number[]; /** Columns that differ. */ changed: number[] };
export type Comparison = { columns: ComparedColumn[]; rows: ComparedRow[]; same: number; changed: number; missing: number; /** Rows of each file whose key an earlier row of it already had. */ repeated: number };

/** The first column all files have whose values are filled, never repeat, and are mostly the same ones in every file.
 * Null: rows are matched by their place. */
export function likelyKey(tables: readonly Table[]): string | null {
  const [first, ...others] = tables;
  if (!first) return null;
  /** The column's values, or null when one is empty or comes twice. */
  const unique = (table: Table, name: string) => {
    const column = table.columns.indexOf(name);
    const seen = new Set<string>();
    if (column < 0) return null;
    for (const row of table.rows) {
      const cell = row[column]!.trim();
      if (!cell || seen.has(cell)) return null;
      seen.add(cell);
    }
    return seen.size ? seen : null;
  };
  return first.columns.find((name) => {
    const mine = unique(first, name);
    return !!mine && others.every((table) => {
      const theirs = unique(table, name);
      if (!theirs) return false;
      let shared = 0;
      for (const cell of theirs) if (mine.has(cell)) shared++;
      return shared * 2 > Math.min(mine.size, theirs.size);
    });
  }) ?? null;
}

/** Puts the rows of the files side by side: by a key column, or by their place when it is null. */
export function compare(tables: readonly Table[], key: string | null): Comparison {
  const names = [...new Set(tables.flatMap((table) => table.columns))];
  const columns: ComparedColumn[] = names.map((name) => ({ name, at: tables.map((table) => table.columns.indexOf(name)), changed: 0 }));
  const rows = new Map<string, ComparedRow>();
  let repeated = 0;
  tables.forEach((table, nth) => {
    const column = key === null ? -1 : table.columns.indexOf(key);
    const seen = new Map<string, number>();
    table.rows.forEach((row, at) => {
      const value = column < 0 ? String(at + 1) : row[column]!.trim();
      const times = (seen.get(value) ?? 0) + 1;
      seen.set(value, times);
      if (times > 1) repeated++;
      // A key that comes twice is matched with the second one of the other file.
      const id = `${times}:${value}`;
      let found = rows.get(id);
      if (!found) rows.set(id, found = { key: value, at: tables.map(() => -1), changed: [] });
      found.at[nth] = at;
    });
  });
  const result: Comparison = { columns, rows: [...rows.values()], same: 0, changed: 0, missing: 0, repeated };
  for (const row of result.rows) {
    columns.forEach((column, place) => {
      let first: string | undefined;
      for (let nth = 0; nth < tables.length; nth++) {
        if (row.at[nth]! < 0 || column.at[nth]! < 0) continue;
        const cell = tables[nth]!.rows[row.at[nth]!]![column.at[nth]!]!;
        if (first === undefined) first = cell;
        else if (!sameValue(first, cell)) { row.changed.push(place); column.changed++; break; }
      }
    });
    if (row.at.includes(-1)) result.missing++;
    else if (row.changed.length) result.changed++;
    else result.same++;
  }
  return result;
}

/** How a column went from the first file to another, the commonest first: "Pop → Rock, 12 rows". */
export function moves(tables: readonly Table[], { columns, rows }: Comparison, place: number, other = 1): { from: string; to: string; rows: number }[] {
  const { at } = columns[place]!;
  const counts = new Map<string, { from: string; to: string; rows: number }>();
  for (const row of rows) {
    if (!row.changed.includes(place) || row.at[0]! < 0 || row.at[other]! < 0 || at[0]! < 0 || at[other]! < 0) continue;
    const [from, to] = [tables[0]!.rows[row.at[0]!]![at[0]!]!, tables[other]!.rows[row.at[other]!]![at[other]!]!];
    if (sameValue(from, to)) continue;
    const id = JSON.stringify([from, to]);
    const found = counts.get(id);
    if (found) found.rows++; else counts.set(id, { from, to, rows: 1 });
  }
  return [...counts.values()].sort((a, b) => b.rows - a.rows).slice(0, 8);
}

export const writeCsv = (rows: readonly (readonly string[])[]) =>
  rows.map((row) => row.map((cell) => (/[",\r\n]|^\s|\s$/.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell)).join(",")).join("\r\n") + "\r\n";

/** Every cell that differs and every row that is missing somewhere, one a line. */
export function differences(tables: readonly Table[], { columns, rows }: Comparison): string[][] {
  const lines = [["row", "difference", "column", ...tables.map(({ name }) => name)]];
  for (const row of rows) {
    if (row.at.includes(-1)) lines.push([row.key, "missing", "", ...row.at.map((at) => (at < 0 ? "missing" : "there"))]);
    for (const place of row.changed) {
      const column = columns[place]!;
      lines.push([row.key, "changed", column.name, ...tables.map((table, nth) => (row.at[nth]! < 0 || column.at[nth]! < 0 ? "" : table.rows[row.at[nth]!]![column.at[nth]!]!))]);
    }
  }
  return lines;
}
