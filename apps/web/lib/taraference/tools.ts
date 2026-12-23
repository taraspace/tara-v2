/**
 * Tara's browser tools. When the person turns them on (On-device AI), each message this tab sends carries
 * `device: {kind: "browser"}` and the core offers the reply `local_gpu`, `local_ai` and `local_js`. The core never
 * runs them: each call waits as a `device` ask until this tab runs it and answers `{ok, result}`.
 */
import type { ChatAsk, ChatDevice, ChatView } from "@tara/sdk";

import { exclusive, isLoaded, isSaved, MODEL, ready, reply, type Message } from "@/lib/taraference/local";

const KEY = "tara.browser-tools";
/** What one answer may carry (the core takes 200,000 characters). */
const MOST = 100_000;

export const BROWSER_TOOLS = ["local_gpu", "local_ai", "local_js"] as const;
export const isBrowserTool = (tool: string) => (BROWSER_TOOLS as readonly string[]).includes(tool);

export function browserToolsOn(): boolean {
  try {
    return window.localStorage.getItem(KEY) === "on";
  } catch {
    return false;
  }
}

export function setBrowserTools(on: boolean) {
  try {
    if (on) window.localStorage.setItem(KEY, "on");
    else window.localStorage.removeItem(KEY);
  } catch {
    // Without storage the switch does not stick; nothing else depends on it.
  }
}

/** What a message from this tab says about the device, when the person allowed it. */
export const browserDevice = (): ChatDevice | undefined => (typeof window !== "undefined" && browserToolsOn() ? { kind: "browser" } : undefined);

const cut = (text: string) => (text.length > MOST ? `${text.slice(0, MOST)}\n[cut at ${MOST} characters]` : text);

/** Runs one call. Never throws: what went wrong is the answer. */
export async function runBrowserTool(tool: string, input: Record<string, unknown>): Promise<{ ok: boolean; result: string }> {
  try {
    if (tool === "local_gpu") return { ok: true, result: await gpu() };
    if (tool === "local_ai") return await ai(input);
    if (tool === "local_js") return await js(input);
    return { ok: false, result: `This browser has no tool named ${tool}.` };
  } catch (error) {
    return { ok: false, result: error instanceof Error ? error.message : String(error) };
  }
}

type Gpu = {
  requestAdapter: (options?: { powerPreference?: string }) => Promise<{ info?: Record<string, string>; limits: Record<string, number>; features: Set<string> } | null>;
};

async function gpu(): Promise<string> {
  const nav = navigator as Omit<Navigator, "gpu"> & { gpu?: Gpu; deviceMemory?: number };
  const about: Record<string, unknown> = {
    cpuThreads: nav.hardwareConcurrency ?? null,
    memoryGB: nav.deviceMemory ?? null,
    platform: nav.userAgent,
    modelSaved: await isSaved().catch(() => false),
    modelLoaded: isLoaded(),
  };
  if (!nav.gpu) return JSON.stringify({ ...about, webgpu: false }, null, 2);
  const adapter = await nav.gpu.requestAdapter({ powerPreference: "high-performance" });
  if (!adapter) return JSON.stringify({ ...about, webgpu: true, adapter: null }, null, 2);
  const info = adapter.info ?? {};
  const limits: Record<string, number> = {};
  for (const key of ["maxBufferSize", "maxStorageBufferBindingSize", "maxComputeWorkgroupSizeX", "maxComputeInvocationsPerWorkgroup", "maxComputeWorkgroupStorageSize"]) limits[key] = adapter.limits[key];
  return JSON.stringify({
    ...about,
    webgpu: true,
    adapter: { vendor: info.vendor, architecture: info.architecture, device: info.device, description: info.description },
    limits,
    features: [...adapter.features].sort(),
  }, null, 2);
}

async function ai(input: Record<string, unknown>): Promise<{ ok: boolean; result: string }> {
  const prompt = typeof input.prompt === "string" ? input.prompt.trim() : "";
  if (!prompt) return { ok: false, result: "A prompt is needed." };
  if (!isLoaded() && !(await isSaved())) {
    return { ok: false, result: `The model is not downloaded in this browser. The person can download it (${Math.round(MODEL.bytes / 1e6)} MB) in the On-device AI app, then ask again.` };
  }
  const most = typeof input.max_tokens === "number" ? Math.max(1, Math.min(512, Math.floor(input.max_tokens))) : 256;
  const messages: Message[] = [
    ...(typeof input.system === "string" && input.system.trim() ? [{ role: "system" as const, content: input.system.trim() }] : []),
    { role: "user", content: prompt },
  ];
  const text = await ready(() => {}, new AbortController().signal);
  const done = await exclusive(() => reply(text, messages, () => {}, () => false, most));
  // The engine's adapter name is often empty in browsers, which hide it; then it is just this GPU.
  const adapter = ((JSON.parse(text.info()) as { adapter?: string }).adapter ?? "").replace(/\(.*\)/, "").trim() || "this GPU";
  const cut = done.tokens >= most ? `, cut at the ${most}-token limit` : "";
  return { ok: true, result: `${done.reply}\n\n[${MODEL.name} on ${adapter}: ${done.tokens} tokens, ${done.perSecond.toFixed(1)} a second${cut}]` };
}

/**
 * Runs code in a frame with `allow-scripts` only (an opaque origin: no cookies, storage or page) and a CSP with no
 * network, so it can compute and nothing else. It is removed when done or when its time is up.
 */
function js(input: Record<string, unknown>): Promise<{ ok: boolean; result: string }> {
  const code = typeof input.code === "string" ? input.code : "";
  if (!code.trim()) return Promise.resolve({ ok: false, result: "Code is needed." });
  const seconds = typeof input.seconds === "number" ? Math.max(1, Math.min(30, Math.floor(input.seconds))) : 10;
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-scripts");
  frame.setAttribute("aria-hidden", "true");
  frame.style.display = "none";
  frame.srcdoc = `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'"><script>
addEventListener("message", async (event) => {
  const logs = [];
  const show = (v) => { try { return typeof v === "string" ? v : JSON.stringify(v); } catch { return String(v); } };
  for (const level of ["log", "info", "warn", "error"]) console[level] = (...args) => { logs.push(args.map(show).join(" ")); };
  let ok = true, value;
  try {
    const AsyncFunction = (async () => {}).constructor;
    value = await new AsyncFunction(event.data)();
  } catch (error) {
    ok = false;
    value = error && error.stack ? String(error.stack) : String(error);
  }
  let returned;
  try { returned = value === undefined ? undefined : typeof value === "string" ? value : JSON.stringify(value, null, 2); } catch { returned = String(value); }
  parent.postMessage({ tara: "local_js", ok, logs, returned }, "*");
}, { once: true });
parent.postMessage({ tara: "local_js", ready: true }, "*");
</script>`;
  return new Promise((resolve) => {
    // Its time starts when the frame is added below; `end` is defined before it can fire.
    const timer = setTimeout(() => end({ ok: false, result: `Stopped after ${seconds} seconds.` }), seconds * 1000);
    const end = (answer: { ok: boolean; result: string }) => {
      clearTimeout(timer);
      window.removeEventListener("message", onMessage);
      frame.remove();
      resolve(answer);
    };
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frame.contentWindow || event.data?.tara !== "local_js") return;
      if (event.data.ready) {
        frame.contentWindow?.postMessage(code, "*");
        return;
      }
      const parts = [
        ...(event.data.logs?.length ? [`Logged:\n${(event.data.logs as string[]).join("\n")}`] : []),
        ...(event.data.returned !== undefined ? [`${event.data.ok ? "Returned" : "Failed"}:\n${String(event.data.returned)}`] : []),
      ];
      end({ ok: Boolean(event.data.ok), result: cut(parts.join("\n\n") || "Done; nothing was logged or returned.") });
    };
    window.addEventListener("message", onMessage);
    document.body.append(frame);
  });
}

type Answer = (id: string, turn: string, call: string, reply: { ok: boolean; result: string }) => Promise<void>;

/**
 * Watches the chats this tab holds and answers the browser calls waiting in them, each once. Calls are answered
 * whether or not the switch is still on: a reply was only offered them because a message from here allowed it.
 */
export function watchBrowserCalls(subscribe: (listener: (chats: Record<string, ChatView | undefined>) => void) => () => void, answer: Answer) {
  if (typeof window === "undefined") return () => {};
  const taken = new Set<string>();
  return subscribe((chats) => {
    for (const [id, view] of Object.entries(chats)) {
      for (const turn of view?.turns ?? []) {
        if (turn.status !== "waiting") continue;
        for (const ask of turn.asks as ChatAsk[]) {
          if (ask.kind !== "device" || ask.state !== "open" || !isBrowserTool(ask.tool)) continue;
          const key = `${turn.id}:${ask.call}`;
          if (taken.has(key)) continue;
          taken.add(key);
          const input = ask.arguments && typeof ask.arguments === "object" ? (ask.arguments as Record<string, unknown>) : {};
          void runBrowserTool(ask.tool, input).then((result) => answer(id, turn.id, ask.call, result));
        }
      }
    }
  });
}
