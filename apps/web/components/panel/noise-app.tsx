"use client";

import { Mic, OctagonX, Send } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { AppBar } from "@/components/panel/app-bar";
import { groupLevel, NOISE_GROUPS, sigmoid, smoothInto, topLabels, type ScoredLabel } from "@/lib/noise";

/** TarSonic 1.0: 521 AudioSet classes from a 1.5 s log-mel window. The default and only model. */
const MODEL_URL = "/noise/model3.onnx";
const LABELS_URL = "/noise/labels.json";
const SR = 16000;
const WIN = 24000;
const SMOOTHING = 0.6;
const BADGE_ON = 0.3;
const LIST_MIN = 0.25;
/** The list shows weaker guesses too, with their probability, so more is detected. */
const SHOW_MIN = 0.05;
const SHOW_COUNT = 20;

type NoiseEngine = {
  n_mel(): number;
  push(samples: Float32Array): number;
  take_new_frames(): Float32Array;
  window_frames(n: number): Float32Array;
  free(): void;
};

type OrtSession = { run(feeds: Record<string, unknown>): Promise<Record<string, { data: ArrayLike<number> }>> };
type OrtModule = {
  env: { wasm: { wasmPaths: string; proxy: boolean; numThreads: number } };
  Tensor: new (type: string, data: Float32Array, dims: number[]) => unknown;
  InferenceSession: { create(path: string, opts: { executionProviders: string[] }): Promise<OrtSession> };
};

/** ESM from our own address, so the bundler never touches it (it fetches its own .wasm). */
async function blobImport<T>(path: string): Promise<T> {
  // Load from the real /noise/ URL, never a blob: both engines resolve their
  // .wasm (and ORT its proxy worker) from import.meta.url, which a blob breaks.
  // Built so no bundler rewrites it: Turbopack turns a bare `import(variable)`
  // into a build-time "Cannot find module" error. Our CSP has no script-src
  // directive, so constructing the importer this way stays allowed.
  const load = new Function("url", "return import(url)") as (url: string) => Promise<T>;
  try {
    return await load(new URL(path, window.location.origin).href);
  } catch (error) {
    throw new Error(`audio engine file could not load (${path}) — check your connection and reload`, { cause: error });
  }
}

const WORKLET = `
class Tap extends AudioWorkletProcessor {
  constructor() { super(); this.b = new Float32Array(1024); this.n = 0; }
  process(inputs) {
    const ch = inputs[0][0];
    if (ch) {
      this.b.set(ch, this.n); this.n += ch.length;
      if (this.n >= 1024) { this.port.postMessage(this.b.slice(0)); this.n = 0; }
    }
    return true;
  }
}
registerProcessor("tap", Tap);`;

type Props = { bar: HTMLElement | null; onText: (text: string) => void };

/** Noise classifier: mic in, TarSonic labels out. Everything stays in this browser. */
export function NoiseApp({ bar, onText }: Props) {
  const [phase, setPhase] = useState<"idle" | "loading" | "live" | "error">("idle");
  const [note, setNote] = useState("Tap Start and make some noise.");
  const [level, setLevel] = useState("");
  const [sounds, setSounds] = useState("—");
  const [bars, setBars] = useState<ScoredLabel[]>([]);
  const [lit, setLit] = useState<boolean[]>(() => NOISE_GROUPS.map(() => false));
  const canvas = useRef<HTMLCanvasElement>(null);

  const engine = useRef<NoiseEngine | null>(null);
  const engineFailed = useRef<string | null>(null);
  const engineLoading = useRef<Promise<NoiseEngine | null> | null>(null);
  const session = useRef<OrtSession | null>(null);
  const labels = useRef<string[]>([]);
  const smooth = useRef<Float32Array | null>(null);
  const ring = useRef({ buf: new Float32Array(WIN), filled: 0 });
  const audio = useRef<{ ctx: AudioContext; stream: MediaStream; timer: number } | null>(null);
  const busy = useRef(false);
  const live = useRef(false);

  async function stop() {
    live.current = false;
    const playing = audio.current;
    audio.current = null;
    if (playing) {
      clearInterval(playing.timer);
      playing.stream.getTracks().forEach((track) => track.stop());
      await playing.ctx.close().catch(() => {});
    }
    setPhase((phase) => (phase === "live" ? "idle" : phase));
    setNote("Stopped. Tap Start to listen again.");
  }

  // The WASM ear loads in the background, but Start never depends on that race:
  // it loads the engine itself if needed and says exactly what failed.
  async function ensureEngine(): Promise<NoiseEngine | null> {
    if (engine.current) return engine.current;
    if (!engineLoading.current) {
      engineLoading.current = (async () => {
        const timeout = new Promise<null>((_, reject) => setTimeout(() => reject(new Error("timed out after 15 s — check your connection and reload")), 15000));
        try {
          const mod = await blobImport<{ default: (path: string) => Promise<unknown>; Engine: new () => NoiseEngine }>("/noise/noiseclf.js");
          await Promise.race([mod.default("/noise/noiseclf_bg.wasm"), timeout]);
          engine.current = new mod.Engine();
          engineFailed.current = null;
          return engine.current;
        } catch (error) {
          console.error("Noise classifier: the audio engine could not start", error);
          engineFailed.current = error instanceof Error ? error.message : String(error);
          engineLoading.current = null;
          return null;
        }
      })();
    }
    return engineLoading.current;
  }

  useEffect(() => {
    let gone = false;
    void ensureEngine().then((eng) => {
      if (gone) return;
      if (!eng) {
        setPhase("error");
        setNote(engineFailed.current ? `The audio engine could not start: ${engineFailed.current}` : "The audio engine could not start here.");
      }
    });
    return () => {
      gone = true;
      void stop();
      engine.current?.free();
      engine.current = null;
      engineLoading.current = null;
    };
  }, []);

  function draw(frames: Float32Array, count: number) {
    const node = canvas.current;
    if (!node || !count) return;
    const nm = engine.current?.n_mel() ?? 40;
    const g = node.getContext("2d");
    if (!g) return;
    if (node.width !== 480 || node.height !== nm) {
      node.width = 480;
      node.height = nm;
    }
    const col = g.createImageData(1, nm);
    const heat = (v: number): [number, number, number] => {
      const r = Math.min(1, Math.max(0, 3 * v - 1));
      const gr = Math.min(1, Math.max(0, 3 * v - 0.2)) * Math.min(1, 3 - 3 * v + 0.5);
      const b = Math.min(1, 0.4 + 2 * v) * (1 - Math.max(0, 2 * v - 1));
      return [r * 255, gr * 255, b * 255];
    };
    g.drawImage(node, -count, 0);
    for (let i = 0; i < count; i++) {
      for (let m = 0; m < nm; m++) {
        const v = Math.min(1, Math.max(0, (frames[i * nm + m] + 14) / 14));
        const [r, gr, b] = heat(v);
        const o = (nm - 1 - m) * 4;
        col.data[o] = r;
        col.data[o + 1] = gr;
        col.data[o + 2] = b;
        col.data[o + 3] = 255;
      }
      g.putImageData(col, node.width - count + i, 0);
    }
  }

  async function tick() {
    const run = session.current;
    const eng = engine.current;
    if (!run || !eng || busy.current || !labels.current.length) return;
    const { buf, filled } = ring.current;
    if (filled < 15600) return;
    const w = buf.slice(WIN - filled);
    let e = 0;
    for (let i = 0; i < w.length; i++) e += w[i] * w[i];
    const rms = Math.sqrt(e / w.length);
    const gain = rms > 2e-4 ? Math.min(60, Math.max(1, 0.1 / rms)) : 1;
    setLevel(rms > 0 ? `input ${(20 * Math.log10(rms)).toFixed(0)} dB · gain ×${gain.toFixed(0)}` : "input: no signal");
    for (let i = 0; i < w.length; i++) w[i] *= gain;
    const mel = eng.window_frames(96);
    if (mel.length !== 96 * 40) return;
    const sh = 2 * Math.log(gain);
    for (let i = 0; i < mel.length; i++) mel[i] += sh;
    busy.current = true;
    try {
      const t = performance.now();
      const Tensor = tensorOf.current!;
      const out = await run.run({ mel: new Tensor("float32", mel, [1, 1, 96, 40]) });
      const logits = out.logits.data;
      const probs = Float32Array.from({ length: logits.length }, (_, i) => sigmoid(logits[i]));
      if (!smooth.current || smooth.current.length !== probs.length) smooth.current = new Float32Array(probs);
      smoothInto(smooth.current, probs, SMOOTHING);
      const found = topLabels(smooth.current, labels.current, SHOW_COUNT, SHOW_MIN);
      setSounds(found.length ? found.filter((hit) => hit.pct >= LIST_MIN * 100).map((hit) => hit.label).slice(0, 8).join(" + ") || "…" : "…");
      setBars(found);
      setLit(NOISE_GROUPS.map((group) => groupLevel(smooth.current!, labels.current, group.test) > BADGE_ON));
      setNote(`ready · ${(performance.now() - t).toFixed(0)} ms`);
    } catch {
      setNote("The model stumbled on that window; listening continues.");
    }
    busy.current = false;
  }

  // The ORT module is loaded once and kept for the visit.
  const ortMod = useRef<OrtModule | null>(null);
  const tensorOf = useRef<OrtModule["Tensor"] | null>(null);
  async function loadOrt() {
    if (!ortMod.current) {
      const mod = await blobImport<OrtModule>("/noise/ort.wasm.min.mjs");
      mod.env.wasm.wasmPaths = "/noise/";
      // No proxy worker and no threads: phones abort the worker's own 15 MB wasm
      // fetch ("network error"). The main page downloads it, retries, and hands over the bytes.
      mod.env.wasm.proxy = false;
      mod.env.wasm.numThreads = 1;
      let bytes: ArrayBuffer | null = null;
      let failure: unknown = null;
      for (let attempt = 0; attempt < 3 && !bytes; attempt++) {
        try {
          const res = await fetch("/noise/ort-wasm-simd-threaded.wasm", { cache: "force-cache" });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          bytes = await res.arrayBuffer();
        } catch (error) {
          failure = error;
          await new Promise((done) => setTimeout(done, 800 * (attempt + 1)));
        }
      }
      if (!bytes) throw new Error(`could not download the sound model runtime (${failure instanceof Error ? failure.message : "network error"}) — check your connection and try again`, { cause: failure });
      (mod.env.wasm as unknown as { wasmBinary: Uint8Array }).wasmBinary = new Uint8Array(bytes);
      ortMod.current = mod;
      tensorOf.current = mod.Tensor;
    }
    return ortMod.current;
  }

  async function start() {
    if (phase === "live") {
      void stop();
      return;
    }
    setPhase("loading");
    setNote("Asking for the microphone…");
    // Phones only allow the microphone prompt and audio start inside the tap itself,
    // so both are begun here, before any download or await of ours.
    let stream: MediaStream;
    let ctx: AudioContext;
    try {
      const asking = navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: true },
      });
      const AudioCtor = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      ctx = new AudioCtor({ sampleRate: SR });
      void ctx.resume().catch(() => {});
      stream = await asking;
    } catch (error) {
      setPhase("error");
      setNote(
        error instanceof DOMException && error.name === "NotAllowedError"
          ? "Microphone blocked — allow it for this site, then start again."
          : !window.isSecureContext || !navigator.mediaDevices?.getUserMedia
            ? "This browser or page cannot use the microphone (it needs https)."
            : "Could not open the microphone here.",
      );
      return;
    }
    const release = () => {
      stream.getTracks().forEach((track) => track.stop());
      void ctx.close().catch(() => {});
    };
    setNote("Starting the audio engine…");
    const eng = await ensureEngine();
    if (!eng) {
      release();
      setPhase("error");
      setNote(engineFailed.current ? `The audio engine could not start: ${engineFailed.current}` : "The audio engine could not start here.");
      return;
    }
    setNote("Loading TarSonic 1.0…");
    try {
      if (!session.current) {
        const ort = await loadOrt();
        const [names, create] = await Promise.all([
          (await fetch(LABELS_URL)).json() as Promise<string[]>,
          ort.InferenceSession.create(MODEL_URL, { executionProviders: ["wasm"] }),
        ]);
        labels.current = names;
        session.current = create;
      }
      const url = URL.createObjectURL(new Blob([WORKLET], { type: "text/javascript" }));
      try {
        await ctx.audioWorklet.addModule(url);
      } finally {
        URL.revokeObjectURL(url);
      }
      const src = ctx.createMediaStreamSource(stream);
      const node = new AudioWorkletNode(ctx, "tap");
      const mute = ctx.createGain();
      mute.gain.value = 0;
      src.connect(node).connect(mute).connect(ctx.destination);
      ring.current.filled = 0;
      node.port.onmessage = (event: MessageEvent<Float32Array>) => {
        const chunk = event.data;
        const { buf } = ring.current;
        if (chunk.length >= WIN) buf.set(chunk.subarray(chunk.length - WIN));
        else {
          buf.copyWithin(0, chunk.length);
          buf.set(chunk, WIN - chunk.length);
        }
        ring.current.filled = Math.min(WIN, ring.current.filled + chunk.length);
        // take_new_frames drains on read, so call it once and reuse the frames.
        if (eng.push(chunk) > 0) {
          const frames = eng.take_new_frames();
          draw(frames, frames.length / (eng.n_mel() || 40));
        }
      };
      if (ctx.state !== "running") await ctx.resume();
      live.current = true;
      audio.current = { ctx, stream, timer: window.setInterval(() => void tick(), 150) };
      setPhase("live");
      setNote("listening…");
    } catch (error) {
      release();
      console.error("Noise classifier: could not start listening", error);
      setPhase("error");
      setNote(`Could not start listening: ${error instanceof Error ? error.message : "unknown error"}`);
    }
  }

  const summary = () => {
    const heard = topLabels(smooth.current ?? new Float32Array(0), labels.current, 3, LIST_MIN).map((hit) => `${hit.label} (${hit.pct}%)`);
    return heard.length ? `Hearing: ${heard.join(", ")}` : "Nothing loud enough to name yet.";
  };

  const copyResults = async () => {
    const text = `${summary()}\n${bars.map((hit) => `${hit.label}: ${hit.pct}%`).join("\n")}`;
    try {
      await navigator.clipboard.writeText(text);
      setNote("Copied.");
    } catch {
      setNote("Your browser did not allow copying.");
    }
  };

  return <div className="flex min-h-0 flex-1 flex-col">
    <AppBar
      slot={bar}
      menu={[
        { label: "Copy results", icon: Mic, onSelect: () => void copyResults(), disabled: !bars.length },
        { label: "Send summary to chat", icon: Send, onSelect: () => onText(summary()), disabled: !bars.length },
        { label: phase === "live" ? "Stop listening" : "Start listening", icon: OctagonX, onSelect: () => void start(), separated: true },
      ]}
    />
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
      <button
        type="button"
        onClick={() => void start()}
        className={`rounded-xl px-4 py-3 text-sm font-semibold transition-colors ${phase === "live" ? "bg-destructive/15 text-destructive" : "bg-accent text-accent-foreground hover:bg-accent/90"}`}
      >
        {phase === "loading" ? "Loading model…" : phase === "live" ? "Stop listening" : "Start listening"}
      </button>
      <p className="text-center text-xs text-muted-foreground" role="status">{note}{level ? ` · ${level}` : ""}</p>
      <canvas ref={canvas} aria-hidden="true" className="h-20 w-full rounded-lg border border-border bg-card object-cover" />
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3" role="list" aria-label="Sound badges">
        {NOISE_GROUPS.map((group, at) => <div key={group.label} role="listitem" className={`rounded-lg px-2 py-2 text-center text-xs font-semibold transition-colors ${lit[at] ? "bg-accent text-accent-foreground" : "bg-muted text-muted-foreground"}`}>{group.label}</div>)}
      </div>
      <p className="min-h-6 text-center text-sm font-medium">{sounds}</p>
      <ul className="space-y-1.5">
        {bars.map((hit) => <li key={hit.label} className="flex items-center gap-2 text-xs">
          <span className="w-32 shrink-0 truncate text-muted-foreground">{hit.label}</span>
          <span className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-muted"><span className="block h-full rounded-full bg-accent" style={{ width: `${hit.pct}%` }} /></span>
          <span className="w-10 shrink-0 text-right tabular-nums text-muted-foreground">{hit.pct}%</span>
        </li>)}
      </ul>
      <p className="text-center text-[11px] leading-5 text-muted-foreground">TarSonic 1.0 · 521 classes · on-device. Mic audio never leaves this browser.</p>
    </div>
  </div>;
}
