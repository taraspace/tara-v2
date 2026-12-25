/**
 * How good are Tara's picture tools? Runs the jobs in `scenarios.ts` through a real core and a real chat model, and reads what is
 * left. The model stays the same, so two cores (before and after a change) are compared by their tools alone.
 *
 *   bun scripts/image-bench/run.ts <core program> <name> [job,job]
 *
 * Needs an empty Postgres (BENCH_DATABASE_URL, a throwaway server: a database is made on it) and Redis (BENCH_REDIS_URL), and the
 * chat model's key (NEXUS_API_KEY, or BENCH_MODEL with its provider's variables). Picture models are stand-ins, but **the chat model is
 * real and its provider bills the key's owner**: one run of all the jobs has used 9 to 14 million tokens. Use a key of its own, not
 * production's, where there is one. BENCH_MAX_TOKENS (3 million if left out) stops everything once that many are used.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { SQL } from "bun";

import { jobs, KIT, passedOn, photos, type After, type Doc, type Job } from "./scenarios";
import { called, serve, tokenFor } from "./stand-in";

const [program, name, wanted] = process.argv.slice(2);
if (!program || !name) throw new Error("usage: run.ts <core program> <name> [job,job]");
const root = join(import.meta.dir, "../..");
const server = process.env.BENCH_DATABASE_URL ?? "postgres://postgres@127.0.0.1:55432", redis = process.env.BENCH_REDIS_URL ?? "redis://127.0.0.1:56379";
if (!/@?(127\.0\.0\.1|localhost)[:/]/.test(server)) throw new Error("Only a database on this machine");
const model = process.env.BENCH_MODEL ?? "nexus-auto";
const most = Number(process.env.BENCH_MAX_TOKENS ?? 3_000_000);
if (!Number.isFinite(most) || most < 0) throw new Error("BENCH_MAX_TOKENS is a number of tokens");
const out = resolve(process.env.BENCH_OUT ?? join(root, ".tmp-dev/image-bench"), name);
mkdirSync(out, { recursive: true });

const database = `bench_${name.replace(/\W/g, "_").toLowerCase()}_${Date.now()}`;
const admin = new SQL(`${server}/postgres`);
await admin.unsafe(`CREATE DATABASE ${database}`);
await admin.end();
const url = `${server}/${database}`;
const db = new SQL(url, { max: 10 });
for (const file of ["0000_init", "0001_hq", "0002_polite_the_captain"]) for (const part of readFileSync(join(root, `services/api/drizzle/${file}.sql`), "utf8").split("--> statement-breakpoint")) if (part.trim()) await db.unsafe(part);

const port = 40000 + Math.floor(Math.random() * 20000), world = serve(port + 1), core = `http://127.0.0.1:${port}`, folder = join(out, "files");
// A core built in this checkout reads `services/core/.env.local` for every name that is not set, and that file may hold real keys
// (storage, email, servers). Each of its names is set here, blank unless the benchmark needs it, so none is ever used.
const local = Bun.file(join(root, "services/core/.env.local"));
const blank = Object.fromEntries((await local.exists() ? await local.text() : "").split("\n").flatMap((line) => { const found = /^\s*(?:export\s+)?([A-Za-z_]\w*)\s*=/.exec(line); return found ? [[found[1]!, ""]] : []; }));
const env: Record<string, string> = {
  ...blank,
  PATH: process.env.PATH ?? "", SystemRoot: process.env.SystemRoot ?? "", TEMP: process.env.TEMP ?? "", RUST_LOG: "warn",
  DATABASE_URL: url, REDIS_URL: `${redis}/${port % 16}`, CORE_API_KEY: "bench-only-key-bench-only", CORE_BIND: `127.0.0.1:${port}`, ROUTING_CONFIG: join(root, "config/routes.json"),
  AUTH_JWKS_URL: `http://127.0.0.1:${port + 1}/jwks`, PROVIDERS: process.env.BENCH_PROVIDERS ?? "nexus,google,bedrock", SPACES_DIR: folder, CHAT_PER_COPY: "12",
  GOOGLE_BASE_URL: `http://127.0.0.1:${port + 1}`, GOOGLE_API_KEY: "none", BEDROCK_BASE_URL: `http://127.0.0.1:${port + 1}`, BEDROCK_API_KEY: "none",
  ...Object.fromEntries(Object.entries(process.env).filter(([key]) => /^NEXUS_(BASE_URL|API_KEY)$/.test(key)) as [string, string][]),
};
const log = Bun.file(join(out, "core.log"));
if (await Bun.spawn([program, "migrate"], { env, stdout: log, stderr: log }).exited) throw new Error(`migrate failed: ${join(out, "core.log")}`);
const child = Bun.spawn([program], { env, stdout: log, stderr: log });
process.on("exit", () => child.kill());
for (let tries = 0; ; tries++) {
  if (await fetch(`${core}/health`).then((r) => r.status < 500, () => false)) break;
  if (tries > 150 || child.exitCode !== null) throw new Error(`the core did not start: ${join(out, "core.log")}`);
  await Bun.sleep(200);
}

/** What the chat model has read and written so far. Past the limit the core is stopped at once, so no reply can go on spending. */
let over = false;
const used = async () => Number((await db`SELECT coalesce(sum(coalesce(input_tokens, 0) + coalesce(output_tokens, 0)), 0) AS n FROM core.generation`)[0].n);
const watch = async () => {
  if (!over && await used() >= most) { over = true; child.kill(); console.log(`STOPPED: the limit of ${most} tokens is reached`); }
  return over;
};

type Said = { role: string; content: unknown; tool_calls?: { id: string; function: { name: string; arguments: string } }[]; tool_call_id?: string };
type Row = { job: string; who: string; title: string; checks: [string, boolean][]; calls: number; failed: string[]; ai: number; passedOn: boolean; seconds: number; status: string; reply: string };

async function person(job: Job) {
  const id = crypto.randomUUID(), session = crypto.randomUUID();
  await db`INSERT INTO public."user" (id, name, email, email_verified) VALUES (${id}, 'Bench', ${`${id}@test.local`}, true)`;
  await db`INSERT INTO public.session (id, user_id, token, expires_at) VALUES (${session}, ${id}, ${session}, now() + interval '3 hours')`;
  await db`INSERT INTO core.account (id) VALUES (${id})`;
  await db`INSERT INTO core.wallet (account_id, paid) VALUES (${id}, 1000000)`;
  const token = tokenFor(id, session);
  const ask = async (path: string, body?: unknown, method = body === undefined ? "GET" : "POST", type = "application/json") => {
    const answer = await fetch(core + path, { method, headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "content-type": type }) }, body: body === undefined ? undefined : body instanceof Uint8Array ? body as BodyInit : JSON.stringify(body) });
    if (!answer.ok) throw new Error(`${path}: ${answer.status} ${(await answer.text()).slice(0, 300)}`);
    return answer.status === 204 ? null : answer.json();
  };
  const act = async (action: string, input: unknown) => (await ask(`/v1/apps/design/${action}`, input)).result;
  const keep = async (what: Uint8Array, as: string) => { const kept = await ask(`/v1/images/keep?name=${as}&once=${crypto.randomUUID()}`, what, "POST", "image/png"); return `${kept.spaceSlug}/${kept.saved}`; };
  let logo = "";
  if (job.kit) {
    const all: [keyof typeof photos, string, string][] = [["logo", "Lotus logo", "logo"], ["mugA", "Red mug", "product"], ["mugB", "Green mug", "product"]];
    for (const [photo, label, kind] of all) {
      const picture = await keep(photos[photo], label.replace(" ", "-"));
      // A core without assets has them only as files in Spaces: what a person could give it then.
      const added = await act("add_asset", { picture, kit: KIT.kit, name: label, kind }).catch(() => ({ picture }));
      if (kind === "logo") logo = added.picture;
    }
    await act("set_kit", KIT).catch(() => undefined);
  }
  if (job.design) {
    const kept = JSON.stringify(job.design).includes("me.png") ? await keep(photos.me, "me") : "";
    const operations = JSON.parse(JSON.stringify(job.design).replaceAll('"me.png"', JSON.stringify(kept)).replaceAll('"LOGO"', JSON.stringify(logo)));
    await act("create_design", { name: "work", width: job.size![0], height: job.size![1], operations });
  }
  return { id, ask, act };
}

async function run(job: Job): Promise<Row> {
  const { id, ask, act } = await person(job), chat = crypto.randomUUID(), started = Date.now();
  const designs = async () => new Map<string, Doc>(await Promise.all(((await act("list_designs", {})).designs as { name: string; updatedAt: string }[]).sort((a, b) => a.updatedAt.localeCompare(b.updatedAt)).map(async ({ name: one }) => [one, JSON.parse((await act("read_design", { name: one, full: true })).design)] as [string, Doc])));
  const before = await designs(), [{ now: since }] = await db`SELECT now()`;
  let status = "done", reply = "";
  for (const [at, text] of job.says.entries()) {
    if (await watch()) throw new Error("token limit");
    const turn = crypto.randomUUID();
    const images = at === 0 && !job.design ? (job.photos ?? []).map((photo) => ({ key: `chat/${id}/${photo}.png`, url: `data:image/png;base64,${photos[photo].toString("base64")}` })) : [];
    await ask(`/v1/chats/${chat}/turns`, { id: turn, text, model, images });
    const until = Date.now() + 420_000;
    do {
      await Bun.sleep(700);
      if (await watch()) throw new Error("token limit");
      [{ status }] = await db`SELECT status FROM core.turn WHERE id = ${turn}`;
    } while (["queued", "running", "waiting"].includes(status) && Date.now() < until);
    const said = await db`SELECT body FROM core.message WHERE turn_id = ${turn} ORDER BY id` as { body: Said }[];
    reply = String(said.findLast(({ body }) => body.role === "assistant" && typeof body.content === "string" && body.content)?.body.content ?? "");
    if (status !== "done") break;
  }
  const said = (await db`SELECT m.body FROM core.message m JOIN core.turn t ON t.id = m.turn_id WHERE t.account_id = ${id} ORDER BY m.id` as { body: Said }[]).map(({ body }) => body);
  const calls = said.flatMap((body) => body.tool_calls ?? []);
  const runs = await db`SELECT r.name, r.ok, r.call_id FROM core.tool_run r JOIN core.turn t ON t.id = r.turn_id WHERE t.account_id = ${id}` as { name: string; ok: boolean | null; call_id: string }[];
  const files = await db`SELECT f.name, f.id, f.space_id FROM core.space_file f JOIN core.space s ON s.id = f.space_id WHERE s.owner_id = ${id} AND f.state = 'shown' AND f.created_at > ${since} ORDER BY f.created_at` as { name: string; id: string; space_id: string }[];
  const audits = await db`SELECT tool, prompt FROM core.image_audit WHERE account_id = ${id} AND coalesce(tool, 'generate') <> 'pen'` as { tool: string | null; prompt: string }[];
  const names: Record<string, string> = { background: "remove-background", erase: "erase-object", replace: "search-replace", recolor: "search-recolor", sketch: "control-sketch" };
  const after: After = {
    before, designs: await designs(), reply, tools: calls.map((call) => call.function.name),
    files: files.map((file) => ({ name: file.name, bytes: readFileSync(join(folder, "spaces", file.space_id, file.id)) })),
    called: audits.map(({ tool, prompt }) => ({ tool: names[tool ?? ""] ?? tool ?? "generate", prompt })),
    kits: await act("list_assets", {}).then((found) => found.kits, () => []),
    file: async (picture) => {
      const [slug, file] = picture.includes("/") ? picture.split("/") : [null, picture];
      const [row] = await db`SELECT f.id, f.space_id FROM core.space_file f JOIN core.space s ON s.id = f.space_id WHERE s.owner_id = ${id} AND f.name = ${file} AND (${slug}::text IS NULL OR s.slug = ${slug}) ORDER BY f.created_at DESC LIMIT 1`;
      return readFileSync(join(folder, "spaces", row.space_id, row.id));
    },
  };
  const checks = await job.check(after);
  const failed = runs.filter((one) => one.ok === false).map((one) => `${one.name}: ${String(said.find((body) => body.role === "tool" && body.tool_call_id === one.call_id)?.content ?? "").slice(0, 220)}`);
  writeFileSync(join(out, `${job.id}.json`), JSON.stringify(said, (key, value) => (key === "url" && String(value).startsWith("data:") ? "data:…" : value), 1));
  for (const one of after.designs.keys()) await act("export_design", { name: one, format: "png", maxSize: 900, screen: true }).then((made) => writeFileSync(join(out, `${job.id}--${one}.png`), Buffer.from(made.data, "base64")), () => undefined);
  for (const file of after.files.slice(-4)) writeFileSync(join(out, `${job.id}--file-${file.name}`), file.bytes);
  return { job: job.id, who: job.who, title: job.title, checks, calls: calls.length, failed, ai: after.called.length, passedOn: passedOn(reply), seconds: Math.round((Date.now() - started) / 1000), status, reply };
}

const todo = jobs.filter((job) => !wanted || wanted.split(",").includes(job.id)), rows: Row[] = [];
await Promise.all(Array.from({ length: 8 }, async () => {
  for (let job = todo.shift(); job; job = todo.shift()) {
    if (over) break;
    const row = await run(job).catch((error): Row => ({ job: job!.id, who: job!.who, title: job!.title, checks: [["ran", false]], calls: 0, failed: [String(error)], ai: 0, passedOn: false, seconds: 0, status: "broken", reply: "" }));
    rows.push(row);
    console.log(`${row.checks.every(([, ok]) => ok) ? "ok  " : "MISS"} ${row.job.padEnd(15)} ${row.checks.filter(([, ok]) => ok).length}/${row.checks.length} calls ${row.calls} failed ${row.failed.length} ai ${row.ai} ${row.seconds}s ${row.status}${row.passedOn ? " PASSED ON" : ""} ${row.checks.filter(([, ok]) => !ok).map(([what]) => what).join("; ")}`);
  }
}));
rows.sort((a, b) => jobs.findIndex((job) => job.id === a.job) - jobs.findIndex((job) => job.id === b.job));
writeFileSync(join(out, "result.json"), JSON.stringify(rows, null, 1));
const sum = (pick: (row: Row) => number) => rows.reduce((total, row) => total + pick(row), 0);
console.log(JSON.stringify({ name, model, tokens: await used(), stopped: over, jobsDone: `${rows.filter((row) => row.checks.every(([, ok]) => ok)).length}/${rows.length}`, checks: `${sum((row) => row.checks.filter(([, ok]) => ok).length)}/${sum((row) => row.checks.length)}`, calls: sum((row) => row.calls), failedCalls: sum((row) => row.failed.length), aiPictures: sum((row) => row.ai), passedOn: rows.filter((row) => row.passedOn).length }));
child.kill();
world.stop(true);
await db.end();
process.exit(0);
