/**
 * Loads the Tipiṭaka into its own Postgres (`TIPITAKA_DATABASE_URL`), from a checkout of tipitaka.org's XML (folders
 * romn, mymr, thai and tipitaka.org/<script>/tree.json). It drops and remakes its two tables in one transaction, so
 * run it only against the Tipiṭaka's database. Needs `psql`. The texts are the Vipassana Research Institute's, for
 * non-commercial use with credit.
 *
 *   TIPITAKA_DATABASE_URL=… bun crates/tipitaka/data/build.ts <checkout>
 */
import { closeSync, existsSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const [from] = process.argv.slice(2);
const url = process.env.TIPITAKA_DATABASE_URL;
if (!from || !url) throw new Error("usage: TIPITAKA_DATABASE_URL=… bun build.ts <checkout>");
const SCRIPTS = ["romn", "mymr", "thai"] as const;

const load = (path: string) => {
  const bytes = readFileSync(path);
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le" : bytes[0] === 0xfe && bytes[1] === 0xff ? "utf-16be" : "utf-8";
  return new TextDecoder(encoding).decode(bytes);
};
const unescape = (text: string) => text.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");

type Para = { kind: string; n: string | null; text: string };
/** The paragraphs and headings of one file, in order. Page breaks and editors' notes on variant readings are left out. */
const paragraphs = (xml: string): Para[] =>
  [...xml.matchAll(/<(p|head|trailer)\b([^>]*?)(?:\/>|>([\s\S]*?)<\/\1>)/g)].map(([, tag, attributes, inner = ""]) => ({
    kind: /rend="([^"]*)"/.exec(attributes)?.[1] ?? tag,
    n: /\bn="([^"]*)"/.exec(attributes)?.[1] ?? null,
    text: unescape(inner.replace(/<note>[\s\S]*?<\/note>/g, "").replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim(),
  }));

type Node = { text: string; id?: number; a_attr?: { href?: string }; children?: Node[] };
type Section = { id: number; parent: number | null; depth: number; titles: string[]; file: string | null; at: number; first: number | null; last: number | null };

const trees = SCRIPTS.map((script) => JSON.parse(load(join(from, "tipitaka.org", script, "tree.json"))) as Node[]);
const sections: Section[] = [];
const walk = (nodes: Node[][], parent: number | null, depth: number) => {
  nodes[0].forEach((node, position) => {
    const same = nodes.map((list) => list[position]);
    const href = /^cscd\/(.+?\.(?:mul|att|tik|nrf))(\d*)\.xml$/.exec(node.a_attr?.href ?? "");
    const id = sections.length + 1;
    sections.push({ id, parent, depth, titles: same.map((other) => other?.text ?? node.text), file: href?.[1] ?? null, at: href?.[2] ? Number(href[2]) : 0, first: null, last: null });
    if (node.children) walk(same.map((other) => other?.children ?? []), id, depth + 1);
  });
};
// The tree has one root, the canon itself: its children are what the app lists.
walk(trees.map((tree) => tree[0].children ?? []), null, 0);

/** As the core folds what is searched for (`fold` in lib.rs): lower case, Pali's marks dropped, no hidden joiners. */
const fold = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f\u200b-\u200d]/g, "").normalize("NFC").toLowerCase();

/** One line of Postgres's `COPY` text form. */
const row = (...fields: (string | number | null)[]) => `${fields.map((field) => (field === null ? "\\N" : String(field).replace(/\\/g, "\\\\").replace(/\t/g, "\\t"))).join("\t")}\n`;

const work = mkdtempSync(join(tmpdir(), "tipitaka-"));
const paragraphFile = openSync(join(work, "para.tsv"), "w");
let next = 1;
const byFile = Map.groupBy(sections.filter((section) => section.file), (section) => section.file!);
const plain = (title: string) => title.replace(/\s+/g, " ").trim().toLowerCase();
let unplaced = 0;
const missing: string[] = [];
for (const [file, leaves] of byFile) {
  if (!existsSync(join(from, "romn", `${file}.xml`))) { missing.push(file); continue; }
  const texts = SCRIPTS.map((script) => paragraphs(load(join(from, script, `${file}.xml`))));
  if (texts.some((text) => text.length !== texts[0].length)) throw new Error(`${file}: the scripts differ in length`);
  leaves.sort((a, b) => a.at - b.at);
  // A section starts at the next heading that carries its title; the first starts where the file does.
  const starts: { leaf: Section; at: number }[] = [{ leaf: leaves[0], at: 0 }];
  for (const leaf of leaves.slice(1)) {
    const title = plain(leaf.titles[0]);
    const after = starts.at(-1)!.at;
    const at = texts[0].findIndex((para, position) => position > after && para.kind !== "bodytext" && plain(para.text) === title);
    if (at < 0) unplaced += 1;
    else starts.push({ leaf, at });
  }
  starts.forEach(({ leaf, at }, position) => {
    const end = starts[position + 1]?.at ?? texts[0].length;
    for (let index = at; index < end; index += 1) {
      if (!texts[0][index].text) continue;
      leaf.first ??= next;
      leaf.last = next;
      const [romn, mymr, thai] = texts.map((text) => text[index].text);
      writeSync(paragraphFile, row(next, leaf.id, texts[0][index].kind, texts[0][index].n, romn, mymr, thai, fold(romn)));
      next += 1;
    }
  });
}
closeSync(paragraphFile);
// A shelf covers everything under it.
for (const section of [...sections].reverse()) {
  const parent = section.parent === null ? null : sections[section.parent - 1];
  if (!parent || section.first === null) continue;
  parent.first = parent.first === null ? section.first : Math.min(parent.first, section.first);
  parent.last = parent.last === null ? section.last : Math.max(parent.last!, section.last!);
}
writeFileSync(join(work, "section.tsv"), sections.map(({ id, parent, titles, first, last }) => row(id, parent, titles[0], titles[1], titles[2], first, last)).join(""));
writeFileSync(join(work, "load.sql"), `
BEGIN;
DROP TABLE IF EXISTS chunk, para, section;
CREATE TABLE section (id int PRIMARY KEY, parent int, romn text NOT NULL, mymr text NOT NULL, thai text NOT NULL, first int, last int);
CREATE TABLE para (id int PRIMARY KEY, section int NOT NULL, kind text NOT NULL, n text, romn text NOT NULL, mymr text NOT NULL, thai text NOT NULL, fold text NOT NULL);
\\copy section FROM 'section.tsv'
\\copy para FROM 'para.tsv'
CREATE INDEX section_parent ON section (parent);
CREATE INDEX para_search ON para USING gin (to_tsvector('simple', fold));
ALTER TABLE section ENABLE ROW LEVEL SECURITY;
ALTER TABLE para ENABLE ROW LEVEL SECURITY;
COMMIT;
ANALYZE;
`);
console.log({ sections: sections.length, paragraphs: next - 1, unplaced, missing });
const loaded = Bun.spawnSync(["psql", url, "-X", "-q", "-v", "ON_ERROR_STOP=1", "-f", "load.sql"], { cwd: work, stdout: "inherit", stderr: "pipe", env: { ...process.env, PGCLIENTENCODING: "UTF8" } });
rmSync(work, { recursive: true, force: true });
if (loaded.exitCode !== 0) throw new Error(`the load failed: ${loaded.stderr.toString().replace(/postgres(ql)?:\/\/\S+/g, "…").slice(0, 800)}`);
