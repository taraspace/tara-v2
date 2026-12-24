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

type Ort = typeof import("onnxruntime-web/wasm");

/** Silero VAD v5: the chance (0 to 1) that a 512-sample frame of 16 kHz sound holds speech. */
class Vad {
  private state = new Float32Array(2 * 128);
  private context = new Float32Array(CONTEXT);
  private input = new Float32Array(CONTEXT + FRAME);
  private constructor(private ort: Ort, private session: import("onnxruntime-web/wasm").InferenceSession) {}

  static async load() {
    const ort = await import("onnxruntime-web/wasm");
    ort.env.wasm.wasmPaths = "/ort/";
    ort.env.wasm.numThreads = 1;
    ort.env.logLevel = "error";
    const session = await ort.InferenceSession.create("/models/silero_vad.onnx", { executionProviders: ["wasm"] });
    return new Vad(ort, session);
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
export type Listening = { stop: () => void; flush: () => void; mute: (muted: boolean) => void; usingModel: boolean };

/** Opens the microphone. `onSegment` gets each finished stretch of speech as 512-sample frames; `onLevel` the live state. */
export async function listen(onSegment: (frames: Float32Array[]) => void, onLevel: (speaking: boolean, score: number, loudness: number) => void,
  { cancelAll = false, hangover }: { cancelAll?: boolean; hangover?: number } = {}): Promise<Listening> {
  // `cancelAll` asks for everything the computer is playing to be taken out, the device's own reading voice included;
  // it works the microphone harder, so only for when something is read aloud. A
  // browser that does not know the word reads it as `true`, ordinary echo cancellation. The type knows only booleans.
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: cancelAll ? "all" as unknown as boolean : true, noiseSuppression: true, autoGainControl: false } });
  try {
    let context: AudioContext;
    try { context = new AudioContext({ sampleRate: 16000 }); } catch { context = new AudioContext(); }
    await context.audioWorklet.addModule("/interpreter-mic-worklet.js");
    const source = context.createMediaStreamSource(stream);
    const node = new AudioWorkletNode(context, "mic-frames", { numberOfInputs: 1, numberOfOutputs: 0 });
    source.connect(node);
    await context.resume();
    const vad = await Vad.load().catch(() => null);
    const segmenter = new Segmenter(onSegment, hangover);
    const queue: Float32Array[] = [];
    let busy = false;
    let stopped = false;
    let muted = false;
    const pump = async () => {
      busy = true;
      try {
        while (queue.length && !stopped) {
          // Far behind (the tab slept): drop the oldest so the model catches up.
          if (queue.length > 300) queue.splice(0, queue.length - 300);
          const frame = queue.shift()!;
          let sum = 0;
          for (const value of frame) sum += value * value;
          const loudness = Math.sqrt(sum / frame.length);
          const score = vad ? await vad.probability(frame).catch(() => 0) : loudness > 0.02 ? 1 : 0;
          if (stopped || muted) break;
          segmenter.push(frame, score);
          onLevel(segmenter.active, score, loudness);
        }
      } finally { busy = false; }
    };
    node.port.onmessage = (event) => { if (muted) return; queue.push(event.data as Float32Array); if (!busy) void pump(); };
    const mute = (next: boolean) => {
      if (next === muted || stopped) return;
      muted = next;
      if (!muted) return;
      queue.length = 0;
      segmenter.drop();
      onLevel(false, 0, 0);
    };
    const stop = () => {
      if (stopped) return;
      stopped = true;
      node.port.onmessage = null;
      segmenter.finish();
      node.disconnect();
      source.disconnect();
      stream.getTracks().forEach((track) => track.stop());
      void context.close().catch(() => undefined);
    };
    stream.getAudioTracks()[0]?.addEventListener("ended", stop);
    return { stop, flush: () => { if (!stopped) segmenter.finish(); }, mute, usingModel: vad !== null };
  } catch (failure) {
    stream.getTracks().forEach((track) => track.stop());
    throw failure;
  }
}
