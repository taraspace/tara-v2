/** Live streaming test: sends one message through the real core and times every SSE event.
 *
 * Run:  bun scripts/stream-test.ts [text]          (MODEL=kimi-k3.1 CORE=http://127.0.0.1:4870)
 * Costs one real model call (a "hi" on kimi-k3.1 is a few cents). Mints its core token
 * through the API's /api/auth/token using a throwaway person + session, then cleans up.
 */
import { SQL } from "bun";
import fs from "node:fs";
import { randomBytes, randomUUID } from "node:crypto";
import { createTaraChat } from "../packages/sdk/src/index.ts";

const CORE = process.env.CORE ?? "http://127.0.0.1:4870";
const API = process.env.API ?? "http://127.0.0.1:4871";
const MODEL = process.env.MODEL ?? "kimi-k3.1";
const TEXT = process.argv[2] ?? "hi";

function envFile(path: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of fs.readFileSync(path, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m) out[m[1]] = m[2].trim().replace(/^["']|["']$/g, "");
  }
  return out;
}
const apiEnv = envFile("services/api/.env.local");
const sql = new SQL(apiEnv.DATABASE_URL);

// Throwaway person + session; the API's bearer plugin turns the session token into
// a session, and /api/auth/token (jwt plugin) mints the 10-minute core token.
const userId = randomUUID();
const sessionId = randomUUID();
const sessionToken = randomBytes(32).toString("hex");
await sql`INSERT INTO public."user" (id, name, email) VALUES (${userId}, 'Stream Test', ${`stream-${userId}@test.local`})`;
await sql`INSERT INTO public."session" (id, user_id, token, expires_at) VALUES (${sessionId}, ${userId}, ${sessionToken}, now() + interval '1 day')`;
const tokenRes = await fetch(`${API}/api/auth/token`, { headers: { authorization: `Bearer ${sessionToken}` } });
if (!tokenRes.ok) throw new Error(`/api/auth/token failed: ${tokenRes.status} ${await tokenRes.text()}`);
const coreToken = ((await tokenRes.json()) as { token?: string }).token;
if (!coreToken) throw new Error("no core token in /api/auth/token response");
const token = () => Promise.resolve(coreToken);

const chat = createTaraChat({ baseUrl: CORE, token });
const models = await chat.models();
if (!models.some((m) => m.id === MODEL)) throw new Error(`no such chat model: ${MODEL}`);

const chatId = randomUUID();
const turn = randomUUID();
console.log(`model=${MODEL} text=${JSON.stringify(TEXT)} chat=${chatId} turn=${turn}`);

const t0 = performance.now();
const at = () => ((performance.now() - t0) / 1000).toFixed(2) + "s";
const seen: Record<string, { n: number; chars: number; first: string }> = {};
const note = (type: string, dt: string, extra = "") => {
  const s = (seen[type] ??= { n: 0, chars: 0, first: "" });
  s.n++;
  if (!s.first) s.first = dt;
  console.log(`+${dt} ${type}${extra}`);
};

// Send first (the events route 404s until the chat exists), then open the SSE stream
// immediately: the worker still needs seconds for provider TTFB, so live delivery
// is proven by text/reasoning events arriving spread over time, not all at the end.
await chat.send(chatId, { id: turn, text: TEXT, model: MODEL });
console.log(`+${at()} sent (202 accepted)`);
const stream = chat.events(turn);
const iter = stream[Symbol.asyncIterator]();

const abort = setTimeout(() => void iter.return?.(), 180_000);
let end: any = null;
for await (const event of { [Symbol.asyncIterator]: () => iter } as AsyncIterable<any>) {
  const e: any = event;
  if (e.type === "reasoning") note("reasoning", at(), ` +${e.text.length} chars`);
  else if (e.type === "text") note("text", at(), ` +${e.text.length} chars`);
  else if (e.type === "tool") note(`tool:${e.name}/${e.status}`, at());
  else if (e.type === "end") { note(`end:${e.status}`, at(), e.error ? ` error=${e.error}` : ""); end = e; break; }
  else note(e.type, at());
}
clearTimeout(abort);

console.log("--- first arrival per kind ---");
for (const [k, s] of Object.entries(seen)) console.log(`${k}: ${s.n} events, first at ${s.first}`);

const view: any = await chat.read(chatId);
for (const m of view.messages.filter((m: any) => m.turn === turn && m.role === "assistant")) {
  console.log(`saved: ms=${m.ms} reasoning_ms=${m.reasoning_ms} usage=${JSON.stringify(m.usage)} model=${m.model}`);
  console.log(`text: ${JSON.stringify(m.text.slice(0, 120))}`);
}
const marks = await sql`SELECT source, body FROM core.turn_profile WHERE turn_id = ${turn} ORDER BY id`;
for (const row of marks) {
  const body: any = typeof row.body === "string" ? JSON.parse(row.body) : row.body;
  if (row.source === "core") console.log("server marks:", JSON.stringify(body.marks ?? body));
  if (row.source === "stream") console.log("stream marks:", JSON.stringify(body));
}

// Clean up test rows (turns/chats cascade; keep the profile for inspection).
await sql`DELETE FROM public."session" WHERE id = ${sessionId}`;
await sql`DELETE FROM public."user" WHERE id = ${userId}`;
console.log(end?.status === "done" || end?.status === "stopped" ? "OK" : `ENDED: ${end?.status}`);
