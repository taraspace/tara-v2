import { expect, test } from "bun:test";

import { Segmenter } from "../lib/interpreter/listen";

const frame = () => new Float32Array(512);
function feed(scores: number[]) {
  const segments: Float32Array[][] = [];
  const segmenter = new Segmenter((frames) => segments.push(frames));
  for (const score of scores) segmenter.push(frame(), score);
  segmenter.finish();
  return segments;
}

test("silence makes no segment", () => {
  expect(feed(Array(200).fill(0.01))).toHaveLength(0);
});

test("a blip shorter than 0.32 s of voice is dropped", () => {
  expect(feed([...Array(20).fill(0), ...Array(5).fill(0.9), ...Array(60).fill(0)])).toHaveLength(0);
});

test("speech is one segment with a lead-in and a tail, then silence is skipped", () => {
  const segments = feed([...Array(30).fill(0), ...Array(40).fill(0.9), ...Array(80).fill(0)]);
  expect(segments).toHaveLength(1);
  // 10 frames before, 40 of voice, 25 held after
  expect(segments[0]).toHaveLength(10 + 40 + 25);
});

test("two stretches with a pause between are two segments", () => {
  const voice = Array(20).fill(0.9);
  const segments = feed([...voice, ...Array(60).fill(0), ...voice, ...Array(60).fill(0)]);
  expect(segments).toHaveLength(2);
});

test("a long unbroken stretch is cut at 15 s", () => {
  const segments = feed(Array(600).fill(0.9));
  expect(segments.length).toBeGreaterThanOrEqual(2);
  expect(segments[0]).toHaveLength(Math.ceil(15_000 / 32));
});

test("a long stretch is cut at a breath after 8 s", () => {
  const segments = feed([...Array(260).fill(0.9), 0.2, ...Array(40).fill(0.9)]);
  expect(segments[0]).toHaveLength(261);
});
