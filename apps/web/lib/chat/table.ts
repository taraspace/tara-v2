/** Reads a table out of a file the person sent, in this browser, to show it in Orbit: CSV, TSV and Excel (.xlsx). */
export type Sheet = { name: string; rows: string[][]; /** Rows in the file, which may be more than are kept. */ total: number };

export const MAX_ROWS = 500;
export const MAX_COLUMNS = 60;
/** How much of a file is kept. A quick look needs little; the table view in Spaces asks for all of it. */
export type Limits = { rows: number; columns: number };
const QUICK: Limits = { rows: MAX_ROWS, columns: MAX_COLUMNS };
/** The most one part of a workbook may unpack to: a small file can hold a huge one. */
const MAX_UNPACKED = 40 * 1024 ** 2;

/** The separator used most in the first line, outside quotes. */
function separator(text: string) {
  const line = text.slice(0, 5000).replace(/"[^"]*"/g, "").split(/\r?\n/, 1)[0]!;
  return [",", ";", "\t", "|"].map((mark) => [mark, line.split(mark).length] as const).sort((a, b) => b[1] - a[1])[0]![0];
}

export function readCsv(text: string, name = "Table", most = QUICK): Sheet {
  const mark = separator(text);
  const rows: string[][] = [];
  let total = 0;
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const endCell = () => { if (row.length < most.columns) row.push(cell); cell = ""; };
  const endRow = () => {
    endCell();
    if (row.some(Boolean)) { total += 1; if (rows.length < most.rows) rows.push(row); }
    row = [];
  };
  for (let at = text.charCodeAt(0) === 0xfeff ? 1 : 0; at < text.length; at++) {
    const char = text[at]!;
    if (quoted) {
      if (char !== '"') cell += char;
      else if (text[at + 1] === '"') { cell += '"'; at++; }
      else quoted = false;
    } else if (char === '"' && !cell) quoted = true;
    else if (char === mark) endCell();
    else if (char === "\n") endRow();
    else if (char !== "\r") cell += char;
  }
  if (cell || row.length) endRow();
  return { name, rows, total };
}

/** The files inside a zip, by name; each is unpacked only when asked for. */
function unzip(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error("Not a workbook");
  const parts = new Map<string, () => Promise<string>>();
  let at = view.getUint32(end + 16, true);
  for (let left = view.getUint16(end + 10, true); left > 0; left--) {
    const [method, size, nameLength, extra, comment, local] = [view.getUint16(at + 10, true), view.getUint32(at + 20, true), view.getUint16(at + 28, true), view.getUint16(at + 30, true), view.getUint16(at + 32, true), view.getUint32(at + 42, true)];
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
    parts.set(name, async () => {
      const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
      const packed = bytes.slice(start, start + size);
      return method === 0 ? new TextDecoder().decode(packed) : inflate(packed);
    });
    at += 46 + nameLength + extra + comment;
  }
  return parts;
}

async function inflate(packed: Uint8Array<ArrayBuffer>) {
  const reader = new Blob([packed]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
  const decoder = new TextDecoder();
  let text = "";
  for (let size = 0; ;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.length;
    if (size > MAX_UNPACKED) { void reader.cancel(); throw new Error("Too big to show"); }
    text += decoder.decode(value, { stream: true });
  }
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const plain = (xml: string) => xml.replace(/&(#x?[\da-f]+|\w+);/gi, (whole, code: string) => {
  if (code[0] !== "#") return ENTITIES[code] ?? whole;
  const point = code[1]?.toLowerCase() === "x" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
  return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : "";
});
/** Every `<tag>` in the XML, whatever its prefix: its attributes and what is inside. */
const tags = (xml: string, tag: string) =>
  [...xml.matchAll(new RegExp(`<(?:\\w+:)?${tag}(\\s[^>]*?)?(?:/>|>([\\s\\S]*?)</(?:\\w+:)?${tag}>)`, "g"))].map((found) => ({ has: found[1] ?? "", inside: found[2] ?? "" }));
const attribute = (has: string, name: string) => plain(new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(has)?.[1] ?? "");
const words = (xml: string) => tags(xml.replace(/<(?:\w+:)?rPh[\s\S]*?<\/(?:\w+:)?rPh>/g, ""), "t").map((t) => plain(t.inside)).join("");

/** Which cell styles are dates: Excel keeps a date as a number, and only its style says so. */
function dateStyles(xml: string) {
  const own = new Map(tags(xml, "numFmt").map(({ has }) => [Number(attribute(has, "numFmtId")), attribute(has, "formatCode")]));
  return tags(tags(xml, "cellXfs")[0]?.inside ?? "", "xf").map(({ has }) => {
    const id = Number(attribute(has, "numFmtId"));
    return (id >= 14 && id <= 22) || /[dy]/i.test((own.get(id) ?? "").replace(/"[^"]*"|\[[^\]]*\]|\\./g, ""));
  });
}

function dated(value: number, from1904: boolean) {
  const time = new Date(Math.round((value - (from1904 ? 24_107 : 25_569)) * 86_400) * 1000);
  if (Number.isNaN(time.getTime())) return String(value);
  const [day, clock] = time.toISOString().split("T") as [string, string];
  return value % 1 ? `${day} ${clock.slice(0, 5)}` : day;
}

const column = (cell: string) => [...(/^[A-Z]+/.exec(cell)?.[0] ?? "")].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0) - 1;

export async function readXlsx(bytes: Uint8Array, most = QUICK): Promise<Sheet[]> {
  const parts = unzip(bytes);
  const read = async (name: string) => (await parts.get(name)?.()) ?? "";
  const [book, links, shared, styles] = await Promise.all([read("xl/workbook.xml"), read("xl/_rels/workbook.xml.rels"), read("xl/sharedStrings.xml"), read("xl/styles.xml")]);
  if (!book) throw new Error("Not a workbook");
  const strings = tags(shared, "si").map(({ inside }) => words(inside));
  const dates = dateStyles(styles);
  const from1904 = /date1904="(1|true)"/.test(book);
  const targets = new Map(tags(links, "Relationship").map(({ has }) => [attribute(has, "Id"), attribute(has, "Target")]));
  const sheets: Sheet[] = [];
  for (const { has } of tags(book, "sheet").slice(0, 20)) {
    const target = targets.get(attribute(has, "r:id")) ?? "";
    const xml = await read(target.startsWith("/") ? target.slice(1) : `xl/${target}`);
    const found = tags(xml, "row").filter((row) => row.inside);
    const rows = found.slice(0, most.rows).map((row) => {
      const cells: string[] = [];
      tags(row.inside, "c").forEach((cell, nth) => {
        const at = attribute(cell.has, "r") ? column(attribute(cell.has, "r")) : nth;
        if (at < 0 || at >= most.columns) return;
        const [type, value] = [attribute(cell.has, "t"), plain(tags(cell.inside, "v")[0]?.inside ?? "")];
        cells[at] = type === "s" ? strings[Number(value)] ?? "" : type === "inlineStr" ? words(cell.inside) : type === "b" ? (value === "1" ? "TRUE" : "FALSE")
          : !type && value && dates[Number(attribute(cell.has, "s"))] ? dated(Number(value), from1904) : value;
      });
      return Array.from(cells, (cell) => cell ?? "");
    });
    sheets.push({ name: attribute(has, "name") || "Sheet", rows, total: found.length });
  }
  return sheets;
}
