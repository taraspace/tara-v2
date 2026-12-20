import { describe, expect, test } from "bun:test";
import { parseScheduledRun } from "@tara/sdk";

describe("a Fellow's scheduled run message", () => {
  test("reads the clock line and keeps the task", () => {
    const text = '[Scheduled run of your fellow "kisky", started by the clock, not by a person. Anything you post is from an AI. Nobody can answer questions in this run. Task run number 3.]\n\nPost one short motivational quote.';
    expect(parseScheduledRun(text)).toEqual({ fellow: "kisky", run: 3, task: "Post one short motivational quote." });
  });

  test("ordinary messages and malformed runs stay ordinary messages", () => {
    expect(parseScheduledRun("hello")).toBeNull();
    expect(parseScheduledRun('[Scheduled run of your fellow "kisky", started by the clock. Task run number 3.]\n\nx')).toBeNull();
  });
});
