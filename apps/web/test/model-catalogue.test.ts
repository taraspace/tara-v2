import { expect, test } from "bun:test";
import type { ModelCard } from "@tara/sdk";

import { everyDay, example, onePrice, sorted, usageByGroup, usd } from "../lib/models";

const chat = { id: "nexus-auto", owned_by: "Fireworks", kind: "chat", pricing: { per: "million", unit: "tokens", input_usd: "2.0000", output_usd: "8.0000" } } as ModelCard;
const ears = { id: "sarvam-saaras-v4", owned_by: "Tara", kind: "transcribe", pricing: { per: "request", unit: "recording", usd: "0.003" } } as ModelCard;
const strange = { ...ears, id: "new-thing", kind: "smell" } as unknown as ModelCard;

test("prices are short but never rounded", () => {
  expect(["2.0000", "0.2300", "0.0375", "40", "0.006"].map(usd)).toEqual(["$2.00", "$0.23", "$0.0375", "$40.00", "$0.006"]);
  expect(onePrice(ears)).toEqual({ amount: "$0.003", unit: "per recording" });
});

test("every model is in a category, even of a kind this version does not know", () => {
  expect(sorted([strange, ears, chat], "all", "").map((section) => section.title)).toEqual(["Chat", "Speech to text", "smell"]);
  expect(sorted([ears, chat], "voice", "").flatMap((section) => section.models)).toEqual([ears]);
  expect(sorted([ears, chat], "all", "fireworks nexus").flatMap((section) => section.models)).toEqual([chat]);
});

test("a model with no example says so instead of showing a broken one", () => {
  expect(example(chat, "/v1")).toContain("/v1/chat/completions");
  expect(example(ears, "/v1")).toBeUndefined();
});

test("days without use are kept as gaps", () => {
  const days = everyDay([{ day: "2026-12-24", requests: 2, cost: 5 }], 3, new Date("2026-12-25T10:00:00Z"));
  expect(days.map((day) => [day.day, day.cost])).toEqual([["2026-12-23", 0], ["2026-12-24", 5], ["2026-12-25", 0]]);
});

test("use is grouped by what a model is for, and each group has its own total", () => {
  const row = (model: string, kind: ModelCard["kind"] | null, cost: number) => ({ model, kind, cost, requests: 1, input_tokens: 0, output_tokens: 0 });
  const groups = usageByGroup([row("kimi-k3", "chat", 50), row("exa-search", "search", 3), row("nexus-auto", "chat", 10), row("gone", null, 1), row("gemini-voice", null, 2)]);
  expect(groups.map((group) => [group.title, group.cost, group.rows.length, group.tokens])).toEqual([["Chat", 60, 2, true], ["Voice", 2, 1, false], ["Search", 3, 1, false], ["Other", 1, 1, false]]);
});
