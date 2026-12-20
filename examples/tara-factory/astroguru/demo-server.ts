/**
 * Local Tara Factory demo for AstroGuru.
 *
 * Simulates what Tara will do: the browser shows the Factory workspace + AstroGuru's screen, the "core" signs
 * a call to the app handler, the handler stores the profile through the storage capability and returns the
 * reading with a `show` id. Nothing runs in the Rust core; this is a Bun preview of the Factory experience.
 *
 *   bun run examples/tara-factory/astroguru/demo-server.ts
 *   open http://127.0.0.1:8787
 */
import { compileApp, createAppHandler, signRequest } from "@tara/app-sdk";

import app from "./app";

const SECRET = "local-astro-demo-secret";
const timestamp = Math.floor(Date.now() / 1000);
const now = () => timestamp;
const artifact = compileApp(app);
const store = new Map<string, Map<string, unknown>>();

const handler = createAppHandler(app, {
  secret: SECRET,
  now,
  capability: async (capability, method, params, account) => {
    if (capability !== "storage") throw new Error(`Capability ${capability} is not available in the demo`);
    const collection = String(params.collection ?? "default");
    const key = String(params.key ?? "");
    const table = store.get(`${account}:${collection}`) ?? new Map<string, unknown>();
    store.set(`${account}:${collection}`, table);
    if (method === "put") {
      table.set(key, params.value);
      return { ok: true };
    }
    if (method === "get") return table.get(key) ?? null;
    if (method === "delete") {
      table.delete(key);
      return { ok: true };
    }
    throw new Error(`Storage method ${method} is not available`);
  },
});

async function call(action: string, input: Record<string, unknown>, account = "demo-account") {
  const body = JSON.stringify(input);
  const signature = signRequest(SECRET, { appId: "astroguru", account, action, timestamp, body });
  const response = await handler(
    new Request(`http://127.0.0.1:8787/v1/apps/astroguru/${action}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-tara-app": "astroguru",
        "x-tara-account": account,
        "x-tara-action": action,
        "x-tara-timestamp": String(timestamp),
        "x-tara-signature": signature,
      },
      body,
    }),
  );
  return { status: response.status, body: (await response.json()) as unknown };
}

const page = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>AstroGuru · Tara Factory demo</title>
<style>
  :root { color-scheme: dark; --bg:#0b0d12; --panel:#121620; --panel2:#171c29; --line:#262d3d; --text:#e8ecf5; --muted:#8b96ad; --accent:#7dd3fc; --accent2:#a78bfa; --ok:#34d399; --warn:#fbbf24; }
  * { box-sizing: border-box; }
  body { margin:0; min-height:100vh; background: radial-gradient(1200px 600px at 15% -10%, #1b2440 0%, transparent 55%), radial-gradient(900px 500px at 100% 0%, #2a1b46 0%, transparent 50%), var(--bg); color:var(--text); font:15px/1.55 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; }
  .wrap { max-width: 1120px; margin: 0 auto; padding: 28px 18px 60px; }
  .top { display:flex; flex-wrap:wrap; align-items:center; gap:12px; margin-bottom:22px; }
  .brand { display:flex; align-items:center; gap:10px; font-weight:700; letter-spacing:.2px; }
  .logo { width:32px; height:32px; border-radius:10px; background:linear-gradient(135deg, var(--accent), var(--accent2)); display:grid; place-items:center; color:#0b0d12; font-weight:800; }
  .pill { border:1px solid var(--line); background:rgba(18,22,32,.7); padding:5px 10px; border-radius:999px; font-size:12px; color:var(--muted); }
  .pill b { color:var(--text); font-weight:600; }
  .grid { display:grid; grid-template-columns: 1.05fr .95fr; gap:18px; align-items:start; }
  @media (max-width: 880px) { .grid { grid-template-columns: 1fr; } }
  .card { background:linear-gradient(180deg, rgba(23,28,41,.92), rgba(18,22,32,.92)); border:1px solid var(--line); border-radius:18px; padding:18px; box-shadow: 0 18px 50px rgba(0,0,0,.28); }
  .card h2 { margin:0 0 4px; font-size:17px; }
  .sub { color:var(--muted); font-size:13px; margin:0 0 14px; }
  .steps { display:flex; flex-wrap:wrap; gap:8px; margin-bottom:16px; }
  .step { font-size:12px; padding:5px 9px; border-radius:999px; border:1px solid var(--line); color:var(--muted); }
  .step.on { border-color: rgba(125,211,252,.55); color:var(--accent); background:rgba(125,211,252,.08); }
  label { display:block; font-size:13px; color:var(--muted); margin:10px 0 4px; }
  input { width:100%; height:42px; border-radius:11px; border:1px solid var(--line); background:#0e121b; color:var(--text); padding:0 12px; font:inherit; outline:none; }
  input:focus { border-color: rgba(125,211,252,.6); box-shadow:0 0 0 3px rgba(125,211,252,.12); }
  .row { display:grid; grid-template-columns:1fr 1fr; gap:10px; }
  .actions { display:flex; flex-wrap:wrap; gap:10px; margin-top:16px; }
  button { border:0; cursor:pointer; font:inherit; border-radius:11px; height:42px; padding:0 16px; font-weight:600; }
  .primary { background:linear-gradient(135deg, var(--accent), var(--accent2)); color:#0b0d12; }
  .ghost { background:transparent; border:1px solid var(--line); color:var(--text); }
  button:disabled { opacity:.5; cursor:not-allowed; }
  .reading { margin-top:16px; border:1px solid rgba(52,211,153,.35); background:rgba(52,211,153,.06); border-radius:14px; padding:14px; display:none; }
  .reading.show { display:block; }
  .reading h3 { margin:0 0 6px; font-size:15px; }
  .tags { display:flex; flex-wrap:wrap; gap:6px; margin-top:10px; }
  .tag { font-size:12px; border:1px solid var(--line); border-radius:999px; padding:3px 8px; color:var(--muted); }
  .error { color:#fca5a5; font-size:13px; margin-top:10px; min-height:18px; }
  .meta { font-size:12px; color:var(--muted); }
  .code { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size:12px; color:#c7d2fe; word-break:break-all; }
  .list { margin:10px 0 0; padding:0; list-style:none; display:grid; gap:8px; }
  .list li { border:1px solid var(--line); border-radius:12px; padding:10px 12px; background:rgba(11,13,18,.35); }
  .list b { font-weight:600; }
  .list small { display:block; color:var(--muted); margin-top:2px; }
  .ask { color:var(--warn); font-size:11px; border:1px solid rgba(251,191,36,.35); padding:1px 6px; border-radius:999px; margin-left:6px; }
  .share { margin-top:14px; border:1px dashed var(--line); border-radius:14px; padding:14px; display:none; }
  .share.show { display:block; }
  .store { display:flex; justify-content:space-between; gap:10px; align-items:center; border:1px solid var(--line); border-radius:12px; padding:10px 12px; margin-top:10px; background:rgba(11,13,18,.35); }
  .store small { color:var(--muted); display:block; }
  .ok { color:var(--ok); font-size:12px; }
  .footer { margin-top:18px; color:var(--muted); font-size:12px; text-align:center; }
</style>
</head>
<body>
<div class="wrap">
  <div class="top">
    <div class="brand"><span class="logo">T</span> Tara Factory</div>
    <span class="pill">app <b>astroguru</b></span>
    <span class="pill">private build</span>
    <span class="pill">hosting <b>Tara</b></span>
    <span class="pill">runtime <b>Bun</b></span>
  </div>

  <div class="grid">
    <section class="card">
      <div class="steps">
        <span class="step on">1 · Build</span>
        <span class="step on">2 · Use privately</span>
        <span class="step">3 · Share</span>
        <span class="step">4 · Others install</span>
      </div>
      <h2>AstroGuru</h2>
      <p class="sub">Upload your birth details. Your data stays in your own app storage; the reading is built from the app's dataset.</p>
      <form id="f">
        <label for="name">Name</label>
        <input id="name" name="name" required maxlength="80" placeholder="Nova" autocomplete="name">
        <div class="row">
          <div>
            <label for="birthDate">Birth date</label>
            <input id="birthDate" name="birthDate" type="date" required>
          </div>
          <div>
            <label for="birthTime">Birth time (optional)</label>
            <input id="birthTime" name="birthTime" type="time">
          </div>
        </div>
        <label for="birthPlace">Birth place (optional)</label>
        <input id="birthPlace" name="birthPlace" maxlength="120" placeholder="Bangkok">
        <div class="actions">
          <button class="primary" type="submit" id="go">Get my reading</button>
          <button class="ghost" type="button" id="shareBtn">Share AstroGuru</button>
        </div>
        <div class="error" id="err" role="alert"></div>
      </form>
      <div class="reading" id="reading" aria-live="polite">
        <h3 id="rTitle"></h3>
        <p id="rSummary" style="margin:0"></p>
        <div class="tags" id="rTags"></div>
        <p class="meta" id="rShow" style="margin:10px 0 0"></p>
      </div>
      <div class="share" id="share">
        <div class="ok">Published for sharing (demo preview)</div>
        <p class="sub" style="margin:6px 0 0">People can find AstroGuru in Explore, consent to <b>identity + storage</b>, and use it in Orbit, chat, CLI and MCP.</p>
        <div class="store">
          <div><b>AstroGuru</b><small>by you · free · 2 actions</small></div>
          <button class="ghost" type="button" id="installBtn">Install</button>
        </div>
        <p class="meta" id="installNote" style="margin:8px 0 0"></p>
      </div>
    </section>

    <aside class="card">
      <h2>Compiled artifact</h2>
      <p class="sub">What Tara Factory publishes to the registry: one contract, every surface.</p>
      <ul class="list" id="actions"></ul>
      <p class="meta" style="margin:12px 0 4px">Capabilities</p>
      <div class="tags" id="caps"></div>
      <p class="meta" style="margin:12px 0 4px">Artifact hash</p>
      <div class="code" id="hash"></div>
      <p class="meta" style="margin:12px 0 4px">Surfaces after publish</p>
      <div class="tags">
        <span class="tag">/v1/apps/astroguru/submit</span>
        <span class="tag">tara astroguru submit</span>
        <span class="tag">MCP tool</span>
        <span class="tag">Tara chat tool</span>
        <span class="tag">SDK apps.run</span>
        <span class="tag">Orbit screen</span>
      </div>
    </aside>
  </div>
  <div class="footer">Local Tara Factory preview · Bun server · signed core→app call · in-memory storage capability</div>
</div>
<script>
const artifact = __ARTIFACT__;
document.getElementById("hash").textContent = artifact.hash;
document.getElementById("caps").innerHTML = artifact.capabilities.map(function (c) { return '<span class="tag">' + c + '</span>'; }).join("");
document.getElementById("actions").innerHTML = artifact.actions.map(function (a) {
  return '<li><b>' + a.name + '</b>' + (a.ask_first ? '<span class="ask">ask first</span>' : '') + '<small>' + a.description + '</small></li>';
}).join("");

const form = document.getElementById("f");
const err = document.getElementById("err");
const go = document.getElementById("go");
const reading = document.getElementById("reading");
const share = document.getElementById("share");

form.addEventListener("submit", async function (event) {
  event.preventDefault();
  err.textContent = "";
  go.disabled = true;
  go.textContent = "Reading the stars...";
  try {
    const data = Object.fromEntries(new FormData(form));
    const response = await fetch("/api/submit", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(data) });
    const answer = await response.json();
    const body = answer.body || {};
    if (answer.status !== 200 || !body.result || !body.result.reading) throw new Error((body && body.error) || "The reading could not be made.");
    const r = body.result.reading;
    document.getElementById("rTitle").textContent = r.title;
    document.getElementById("rSummary").textContent = r.summary;
    document.getElementById("rTags").innerHTML = r.traits.map(function (t) { return '<span class="tag">' + t + '</span>'; }).join("") + '<span class="tag">' + r.element + '</span>';
    document.getElementById("rShow").textContent = "show -> " + (body.show ? body.show.app + ":" + body.show.id : "-");
    reading.classList.add("show");
  } catch (failure) {
    err.textContent = failure instanceof Error ? failure.message : String(failure);
  } finally {
    go.disabled = false;
    go.textContent = "Get my reading";
  }
});

document.getElementById("shareBtn").addEventListener("click", function () {
  share.classList.add("show");
});
document.getElementById("installBtn").addEventListener("click", function () {
  document.getElementById("installNote").textContent = "Installed (demo) — AstroGuru would now open in your Orbit with identity + storage consented.";
});
</script>
</body>
</html>`.replace("__ARTIFACT__", JSON.stringify({ hash: artifact.hash, capabilities: artifact.capabilities, actions: artifact.actions.map((a) => ({ name: a.name, description: a.description, ask_first: a.ask_first })) }));

Bun.serve({
  port: 8787,
  hostname: "127.0.0.1",
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/") return new Response(page, { headers: { "content-type": "text/html; charset=utf-8" } });
    if (url.pathname === "/api/submit" && request.method === "POST") {
      const input = (await request.json()) as Record<string, unknown>;
      return Response.json(await call("submit", input));
    }
    if (url.pathname === "/api/reading" && request.method === "GET") {
      return Response.json(await call("reading", {}));
    }
    if (url.pathname === "/api/artifact" && request.method === "GET") {
      return Response.json({ format: artifact.format, id: artifact.manifest.id, hash: artifact.hash, capabilities: artifact.capabilities, actions: artifact.actions.map((a) => ({ name: a.name, ask_first: a.ask_first, show: a.show })) });
    }
    return new Response("Not found", { status: 404 });
  },
});

console.log("AstroGuru · Tara Factory demo: http://127.0.0.1:8787");
