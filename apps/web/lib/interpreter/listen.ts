"use client";
/**
 * Listening for the Interpreter: microphone → 16 kHz frames (AudioWorklet) → Silero VAD (ONNX, in the browser) → segments of
 * speech. Rules and numbers are those of the Android app (`ListenService.kt`) and the old LinguaLocal web app: speech is
 * a score above 0.5, 0.8 s is kept after the voice stops, 0.32 s before it starts, 0.32 s of clear voice before anything
 * is sent, and a long segment is cut at the next breath after 8 s and always at 15 s. Nothing here leaves the browser;
 * the caller sends each finished segment to the core. If the model cannot load, a plain volume gate stands in.
 */
const FRAME = 512;
const CONTEXT = 64;
const FRAME_MS = 32;
const SPEECH = 0.5;
const BREATH = 0.3;
const HANGOVER = 25;
const PRE_ROLL = 10;
const MIN_VOICED = 10;
const SOFT_CUT_MS = 8_000;
const MAX_SEGMENT_MS = 15_000;
/** Without the model: a frame this loud counts as speech. */
const LOUD = 0.02;
/** The same for sound the model never got to: a little noise sent is better than words lost. */
const HELD_LOUD = 0.01;
/** Frames kept while the model loads or catches up: 32 s. */
const HELD = 1_000;
/** How long the model may take before the volume gate stands in, how long the sound may take to start, and how long
 * the device may keep the microphone from us before we say so. */
const LOAD_MS = 10_000;
const START_MS = 4_000;
const LOST_MS = 5_000;

/** Kept by the browser for a year (`next.config.ts`), so `v` is the start of the file's SHA-256: change the file and
 * `test/listen.test.ts` asks for the new one. */
export const FILES = {
  worklet: "/interpreter-mic-worklet.js?v=bc066816a6",
  mjs: "/ort/ort-wasm-simd-threaded.mjs?v=30ed0b5cd1",
  wasm: "/ort/ort-wasm-simd-threaded.wasm?v=4b884c203b",
  model: "/models/silero_vad.onnx?v=1a153a22f4",
};

type Ort = typeof import("onnxruntime-web/wasm");
type Engine = { ort: Ort; session: import("onnxruntime-web/wasm").InferenceSession };
type Scorer = { probability: (frame: Float32Array) => Promise<number> };

/** The runtime and the model, loaded once a visit; each listening keeps its own state in a `Vad`. */
let engine: Promise<Engine> | null = null;
async function openEngine(): Promise<Engine> {
  const ort = await import("onnxruntime-web/wasm");
  const here = (path: string) => new URL(path, window.location.origin).href;
  ort.env.wasm.wasmPaths = { mjs: here(FILES.mjs), wasm: here(FILES.wasm) };
  ort.env.wasm.numThreads = 1;
  ort.env.logLevel = "error";
  return { ort, session: await ort.InferenceSession.create(FILES.model, { executionProviders: ["wasm"] }) };
}

/** Silero VAD v5: the chance (0 to 1) that a 512-sample frame of 16 kHz sound holds speech. */
class Vad {
  private state = new Float32Array(2 * 128);
  private context = new Float32Array(CONTEXT);
  private input = new Float32Array(CONTEXT + FRAME);
  private constructor(private ort: Ort, private session: import("onnxruntime-web/wasm").InferenceSession) {}

  static async load() {
    engine ??= openEngine();
    try {
      const { ort, session } = await engine;
      return new Vad(ort, session);
    } catch (failure) {
      // The next press tries again.
      engine = null;
      throw failure;
    }
  }

  async probability(frame: Float32Array) {
    const { Tensor } = this.ort;
    this.input.set(this.context, 0);
    this.input.set(frame, CONTEXT);
    const out = await this.session.run({
      input: new Tensor("float32", this.input.slice(), [1, CONTEXT + FRAME]),
      state: new Tensor("float32", this.state, [2, 1, 128]),
      sr: new Tensor("int64", BigInt64Array.from([BigInt(16000)]), []),
    });
    const [score, next] = this.session.outputNames;
    this.state = new Float32Array(out[next].data as Float32Array);
    this.context.set(frame.subarray(FRAME - CONTEXT));
    return (out[score].data as Float32Array)[0];
  }
}

/** Turns a stream of frames and speech scores into finished segments. No audio API in it, so it can be tested. */
export class Segmenter {
  private speaking = false;
  private hangover = 0;
  private voiced = 0;
  private preRoll: Float32Array[] = [];
  private frames: Float32Array[] = [];
  /** `hangover`: how many quiet frames end a segment. */
  constructor(private onSegment: (frames: Float32Array[]) => void, private hangoverFrames = HANGOVER) {}

  get active() { return this.speaking; }

  push(frame: Float32Array, score: number) {
    const voice = score > SPEECH;
    if (voice) this.hangover = this.hangoverFrames; else if (this.hangover > 0) this.hangover--;
    const now = voice || (this.speaking && this.hangover > 0);
    if (!this.speaking && now) {
      this.speaking = true;
      this.frames = this.preRoll;
      this.preRoll = [];
      this.voiced = 0;
    }
    if (!this.speaking) {
      this.preRoll.push(frame);
      if (this.preRoll.length > PRE_ROLL) this.preRoll.shift();
      return;
    }
    this.frames.push(frame);
    if (voice) this.voiced++;
    const length = this.frames.length * FRAME_MS;
    if (!now) this.close(false);
    else if (length >= MAX_SEGMENT_MS || (length >= SOFT_CUT_MS && score < BREATH)) this.close(true);
  }

  /** Forgets the open segment and what led to it: that sound was not the person's. */
  drop() {
    this.speaking = false;
    this.hangover = 0;
    this.voiced = 0;
    this.frames = [];
    this.preRoll = [];
  }

  /** Ends the open segment, if any, as the person pressed stop. */
  finish() {
    if (this.speaking) this.close(false);
  }

  private close(more: boolean) {
    if (this.voiced >= MIN_VOICED) this.onSegment(this.frames);
    this.frames = [];
    this.voiced = 0;
    this.speaking = more;
    if (!more) this.hangover = 0;
  }
}

/** `flush` hands over what has been said so far and goes on listening. `mute` stops hearing without closing the
 * microphone, for while the device itself is speaking. */
export type Listening = { stop: () => void; flush: () => void; mute: (muted: boolean) => void };

type Options = {
  cancelAll?: boolean;
  hangover?: number;
  /** The device took the microphone away (a call, another app, a permission withdrawn): it has been closed. */
  onEnd?: () => void;
  /** How the speech model is loaded; the tests give their own. */
  load?: () => Promise<Scorer>;
};

/** What to tell the person when `listen` fails: only a refusal is cured by allowing the site. */
export function micProblem(failure: unknown): string {
  switch (failure instanceof Error || failure instanceof DOMException ? failure.name : "") {
    case "NotAllowedError": return "The microphone is blocked. Allow it for this site in your browser's settings, then try again.";
    case "NotFoundError": return "No microphone was found on this device.";
    case "NotReadableError":
    case "AbortError": return "The microphone could not be used. Another app or a call may have it: close that and try again.";
    case "NotSupportedError": return "This browser cannot use the microphone here.";
    default: return "The microphone did not start. Try again.";
  }
}
export const MIC_ENDED = "The microphone was turned off by the device. Press it to go on.";

const loudnessOf = (frame: Float32Array) => {
  let sum = 0;
  for (const value of frame) sum += value * value;
  return Math.sqrt(sum / frame.length);
};
const after = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Opens the microphone, and is done as soon as it hears: the speech model loads behind it, and what is said until then
 * is held for it. `onSegment` gets each finished stretch of speech as 512-sample frames; `onLevel` the live state. */
export async function listen(onSegment: (frames: Float32Array[]) => void, onLevel: (speaking: boolean, score: number, loudness: number) => void,
  { cancelAll = false, hangover, onEnd, load = Vad.load }: Options = {}): Promise<Listening> {
  if (!navigator.mediaDevices?.getUserMedia) throw new DOMException("No microphone here", "NotSupportedError");
  // Phones let sound start only inside the tap itself, so this comes before anything is waited for.
  let context: AudioContext;
  try { context = new AudioContext({ sampleRate: 16000 }); } catch { context = new AudioContext(); }
  let stream: MediaStream | undefined;
  try {
    const worklet = context.audioWorklet.addModule(FILES.worklet);
    // Waited for below; until then a failure must not count as unhandled.
    worklet.catch(() => {});
    void context.resume().catch(() => {});
    // `cancelAll` asks for everything the computer is playing to be taken out, the device's own reading voice included;
    // it works the microphone harder, so only for when something is read aloud. A
    // browser that does not know the word reads it as `true`, ordinary echo cancellation. The type knows only booleans.
    stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: cancelAll ? "all" as unknown as boolean : true, noiseSuppression: true, autoGainControl: false } });
    await worklet;
    const opened = stream;
    const source = context.createMediaStreamSource(opened);
    const node = new AudioWorkletNode(context, "mic-frames", { numberOfInputs: 1, numberOfOutputs: 0 });
    source.connect(node);
    // A phone may leave this waiting for ever: then it is a failure, not an endless spinner.
    if (context.state !== "running") await Promise.race([context.resume(), after(START_MS).then(() => { throw new DOMException("The sound did not start", "InvalidStateError"); })]);

    let vad: Scorer | null = null;
    let loaded = false;
    const segmenter = new Segmenter(onSegment, hangover);
    const queue: Float32Array[] = [];
    let busy = false;
    let stopped = false;
    let muted = false;
    const pump = async () => {
      busy = true;
      try {
        for (let done = 1; queue.length && !stopped; done += 1) {
          // Far behind (the tab slept): drop the oldest so the model catches up.
          if (queue.length > HELD) queue.splice(0, queue.length - HELD);
          const frame = queue.shift()!;
          const loudness = loudnessOf(frame);
          const score = vad ? await vad.probability(frame).catch(() => 0) : loudness > LOUD ? 1 : 0;
          if (stopped || muted) break;
          segmenter.push(frame, score);
          onLevel(segmenter.active, score, loudness);
          // Working through what was held must not freeze the page. (A hidden page has slow timers and nothing to freeze.)
          if (done % 32 === 0 && queue.length && typeof document !== "undefined" && !document.hidden) await after(0);
        }
      } finally { busy = false; }
    };
    /** What the model has not scored yet, taken by loudness: the person is done speaking and will not wait for it. */
    const settle = () => { for (const frame of queue.splice(0)) segmenter.push(frame, loudnessOf(frame) > HELD_LOUD ? 1 : 0); };
    node.port.onmessage = (event) => {
      if (muted) return;
      const frame = event.data as Float32Array;
      queue.push(frame);
      if (loaded) { if (!busy) void pump(); return; }
      if (queue.length > HELD) queue.shift();
      onLevel(false, 0, loudnessOf(frame));
    };
    const mute = (next: boolean) => {
      if (next === muted || stopped) return;
      muted = next;
      if (!muted) return;
      queue.length = 0;
      segmenter.drop();
      onLevel(false, 0, 0);
    };
    const track = opened.getAudioTracks()[0];
    let lost: ReturnType<typeof setTimeout> | undefined;
    const stop = () => {
      if (stopped) return;
      stopped = true;
      clearTimeout(lost);
      node.port.onmessage = null;
      settle();
      segmenter.finish();
      node.disconnect();
      source.disconnect();
      opened.getTracks().forEach((one) => one.stop());
      void context.close().catch(() => undefined);
    };
    const end = () => {
      if (stopped) return;
      stop();
      onEnd?.();
    };
    // A call or another app silences the microphone without ending it. Given back soon, listening goes on by itself.
    const deaf = () => !!track?.muted || context.state !== "running";
    const check = () => {
      clearTimeout(lost);
      if (stopped || !deaf()) return;
      void context.resume().catch(() => {});
      lost = setTimeout(() => { if (deaf()) end(); }, LOST_MS);
    };
    track?.addEventListener("ended", end);
    track?.addEventListener("mute", check);
    track?.addEventListener("unmute", check);
    context.addEventListener("statechange", check);

    // Last, so starting the model never holds up the microphone. Too slow or broken: the volume gate stands in.
    void Promise.race([load().catch(() => null), after(LOAD_MS).then(() => null)]).then((found) => {
      vad = found;
      loaded = true;
      if (queue.length && !busy) void pump();
    });
    return { stop, flush: () => { if (stopped) return; settle(); segmenter.finish(); }, mute };
  } catch (failure) {
    stream?.getTracks().forEach((one) => one.stop());
    void context.close().catch(() => undefined);
    throw failure;
  }
}
