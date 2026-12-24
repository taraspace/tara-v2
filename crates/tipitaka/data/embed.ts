/**
 * Adds search by meaning: the root texts (Mūla) in chunks of a few paragraphs, each with its Gemini vector, in the
 * Tipiṭaka's own Postgres (table `chunk`). Run it after `build.ts`, which drops the table. It costs Gemini usage.
 * A stopped run carries on where it was. Needs `psql`.
 *
 *   TIPITAKA_DATABASE_URL=… GOOGLE_API_KEY=… bun crates/tipitaka/data/embed.ts
 */
const url = process.env.TIPITAKA_DATABASE_URL;
const key = process.env.GOOGLE_API_KEY;
if (!url || !key) throw new Error("set TIPITAKA_DATABASE_URL and GOOGLE_API_KEY");
// The same model and size as the core asks with (`lib.rs`): vectors of different models cannot be compared.
const MODEL = "gemini-embedding-2";
const SIZE = 768;
const CHUNK = 1800;
const BATCH = 50;

const psql = async (sql: string) => {
  const run = Bun.spawn(["psql", url, "-X", "-q", "-At", "-v", "ON_ERROR_STOP=1"], { stdin: new TextEncoder().encode(sql), stdout: "pipe", stderr: "pipe", env: { ...process.env, PGCLIENTENCODING: "UTF8" } });
  const [out, error] = await Promise.all([new Response(run.stdout).text(), new Response(run.stderr).text()]);
  if ((await run.exited) !== 0) throw new Error(`psql failed: ${error.replace(/postgres(ql)?:\/\/\S+/g, "…").slice(0, 600)}`);
  return out.trim();
};

await psql(`CREATE EXTENSION IF NOT EXISTS vector;
CREATE TABLE IF NOT EXISTS chunk (para int PRIMARY KEY, section int NOT NULL, heading text, embedding halfvec(${SIZE}) NOT NULL);
ALTER TABLE chunk ENABLE ROW LEVEL SECURITY;`);

type Section = { id: number; parent: number | null; romn: string; first: number; last: number };
const sections = new Map((JSON.parse(await psql("SELECT json_agg(s ORDER BY id) FROM (SELECT id, parent, romn, first, last FROM section) s")) as Section[]).map((s) => [s.id, s]));
const path = (id: number | null): string[] => (id === null ? [] : [...path(sections.get(id)!.parent), sections.get(id)!.romn]);
// The first top shelf is the Tipiṭaka itself; the others are commentaries and later works.
const root = [...sections.values()].find((s) => s.parent === null)!;
const rows = JSON.parse(await psql(`SELECT json_agg(json_build_array(section, id, kind, romn) ORDER BY id) FROM para WHERE id BETWEEN ${root.first} AND ${root.last}`)) as [number, number, string, string][];

type Chunk = { section: number; para: number; heading: string | null; text: string };
const chunks: Chunk[] = [];
let heading: string | null = null;
let section = 0;
for (const [inside, para, kind, text] of rows) {
  if (inside !== section) { section = inside; heading = null; }
  const named = kind === "chapter" || kind === "title" || kind === "subhead";
  if (named) heading = text;
  const last = chunks.at(-1);
  // A heading starts its own chunk, so a chunk is about one thing.
  if (!named && last && last.section === inside && last.text.length + text.length < CHUNK) last.text += `\n${text}`;
  else chunks.push({ section: inside, para, heading, text });
}

const done = new Set((await psql("SELECT para FROM chunk")).split("\n").filter(Boolean).map(Number));
const todo = chunks.filter((chunk) => !done.has(chunk.para));
console.log({ paragraphs: rows.length, chunks: chunks.length, todo: todo.length, characters: todo.reduce((sum, c) => sum + c.text.length, 0) });

const embed = async (texts: string[]): Promise<number[][]> => {
  for (let attempt = 0; ; attempt += 1) {
    const answer = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:batchEmbedContents`, {
      method: "POST",
      headers: { "x-goog-api-key": key, "content-type": "application/json" },
      body: JSON.stringify({ requests: texts.map((text) => ({ model: `models/${MODEL}`, content: { parts: [{ text }] }, outputDimensionality: SIZE })) }),
      signal: AbortSignal.timeout(120_000),
    }).catch(() => null);
    if (answer?.ok) return ((await answer.json()) as { embeddings: { values: number[] }[] }).embeddings.map((e) => e.values);
    if (attempt >= 8 || (answer && ![429, 500, 503].includes(answer.status))) throw new Error(`Gemini answered ${answer?.status}: ${(await answer?.text())?.slice(0, 400)}`);
    await Bun.sleep(Math.min(60_000, 5_000 * 2 ** attempt));
  }
};
const copy = (field: string | number | null) => (field === null ? "\\N" : String(field).replace(/\\/g, "\\\\").replace(/\t/g, "\\t"));

let next = 0;
let saved = 0;
await Promise.all(Array.from({ length: 4 }, async () => {
  while (next < todo.length) {
    const batch = todo.slice(next, (next += BATCH));
    const vectors = await embed(batch.map((c) => `title: ${[...path(c.section).slice(1), c.heading].filter(Boolean).join(" › ")} | text: ${c.text.slice(0, 6000)}`));
    // Saved as it goes, so a stopped run loses one batch at most.
    await psql(`COPY chunk (para, section, heading, embedding) FROM stdin;\n${batch.map((c, at) => [c.para, c.section, c.heading, `[${vectors[at].join(",")}]`].map(copy).join("\t")).join("\n")}\n\\.\n`);
    saved += batch.length;
    if (saved % 1000 < BATCH) console.log(`${saved} of ${todo.length}`);
  }
}));
console.log(await psql("SELECT count(*) || ' chunks, database ' || pg_size_pretty(pg_database_size(current_database())) FROM chunk"));
