import { afterEach, beforeEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { FILES, listen, micProblem } from "../lib/interpreter/listen";

/** A browser with a microphone, as far as `listen` looks. */
const saved = new Map<string, PropertyDescriptor | undefined>();
const put = (name: string, value: unknown) => {
  if (!saved.has(name)) saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
};
let hear: (frame: Float32Array) => void;
let track: EventTarget & { muted: boolean; stop: () => void };
let released: number;
let refuse: Error | null;

beforeEach(() => {
  released = 0;
  refuse = null;
  track = Object.assign(new EventTarget(), { muted: false, stop: () => { released += 1; } });
  const port: { onmessage: ((event: { data: Float32Array }) => void) | null } = { onmessage: null };
  hear = (frame) => port.onmessage?.({ data: frame });
  put("navigator", { mediaDevices: { getUserMedia: async () => {
    if (refuse) throw refuse;
    return { getTracks: () => [track], getAudioTracks: () => [track] };
  } } });
  put("AudioContext", class extends EventTarget {
    state = "running";
    audioWorklet = { addModule: async () => {} };
    resume = async () => {};
    close = async () => { released += 1; };
    createMediaStreamSource = () => ({ connect: () => {}, disconnect: () => {} });
  });
  put("AudioWorkletNode", class { port = port; disconnect = () => {}; });
});
afterEach(() => {
  saved.forEach((was, name) => { if (was) Object.defineProperty(globalThis, name, was); else Reflect.deleteProperty(globalThis, name); });
  saved.clear();
});

const voice = () => new Float32Array(512).fill(0.1);
const silence = () => new Float32Array(512);
const settled = () => new Promise((resolve) => setTimeout(resolve, 20));
const byLoudness = { probability: async (frame: Float32Array) => (frame[0] > 0 ? 0.9 : 0) };

test("it listens before the speech model has loaded, and loses nothing said meanwhile", async () => {
  let ready: (model: typeof byLoudness) => void = () => {};
  const segments: Float32Array[][] = [];
  const listening = await listen((frames) => segments.push(frames), () => {}, { load: () => new Promise((resolve) => { ready = resolve; }) });
  for (let at = 0; at < 20; at += 1) hear(voice());
  for (let at = 0; at < 30; at += 1) hear(silence());
  await settled();
  expect(segments).toHaveLength(0);
  ready(byLoudness);
  await settled();
  expect(segments).toHaveLength(1);
  expect(segments[0].filter((frame) => frame[0] > 0)).toHaveLength(20);
  listening.stop();
});

test("sending before the model has loaded hands over what was said", async () => {
  const segments: Float32Array[][] = [];
  const listening = await listen((frames) => segments.push(frames), () => {}, { load: () => new Promise(() => {}) });
  for (let at = 0; at < 20; at += 1) hear(voice());
  listening.flush();
  expect(segments).toHaveLength(1);
  listening.stop();
});

test("a model that cannot load leaves loudness to decide", async () => {
  const segments: Float32Array[][] = [];
  const listening = await listen((frames) => segments.push(frames), () => {}, { load: async () => { throw new Error("offline"); } });
  await settled();
  for (let at = 0; at < 20; at += 1) hear(voice());
  for (let at = 0; at < 30; at += 1) hear(silence());
  await settled();
  expect(segments).toHaveLength(1);
  listening.stop();
});

test("a microphone the device ends is closed and told, once", async () => {
  let told = 0;
  await listen(() => {}, () => {}, { load: async () => byLoudness, onEnd: () => { told += 1; } });
  track.dispatchEvent(new Event("ended"));
  track.dispatchEvent(new Event("ended"));
  expect(told).toBe(1);
  expect(released).toBe(2);
});

test("a refusal closes the sound and is named as one", async () => {
  refuse = new DOMException("no", "NotAllowedError");
  const failure = await listen(() => {}, () => {}, { load: async () => byLoudness }).then(() => null, (problem: unknown) => problem);
  expect(released).toBe(1);
  expect(micProblem(failure)).toContain("blocked");
  expect(micProblem(new DOMException("none", "NotFoundError"))).not.toContain("Allow");
});

test("each kept file is asked for by its own hash", () => {
  for (const address of Object.values(FILES)) {
    const [path, version] = address.split("?v=");
    const bytes = readFileSync(join(import.meta.dir, "../public", path));
    // Windows checks scripts out with CRLF.
    const content = /\.m?js$/.test(path) ? bytes.toString("utf8").replaceAll("\r", "") : bytes;
    expect(`${path} ${createHash("sha256").update(content).digest("hex").slice(0, 10)}`).toBe(`${path} ${version}`);
  }
});
