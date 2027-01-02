import { describe, expect, test } from "bun:test";
import type { ChatJob, ChatSummary } from "@tara/sdk";

import { groupSessions, holdGroups, workNow } from "@/lib/workspace/session-groups";

const NOW = new Date(2027, 0, 10, 15, 0).getTime();
const HOUR = 3_600_000;
const session = (id: string, hours = 0, more: Partial<ChatSummary> = {}): ChatSummary => ({ id, title: `About ${id}`, updated_at: new Date(NOW - hours * HOUR).toISOString(), working: false, asking: false, ...more });
const job = (id: string, chat: string, more: Partial<ChatJob> = {}): ChatJob => ({ id, chat, title: "", turn: "t", call: "c", tool: "run_code", arguments: "{}", status: "running", stopping: false, pending: false, reply: null, seen: false, result: null, started_at: new Date(NOW - HOUR).toISOString(), ended_at: null, ...more });

describe("sessions by day", () => {
  test("pinned first whatever their date, then by the calendar and not by hours", () => {
    const groups = groupSessions([session("a", 1), session("b", 14), session("c", 16), session("d", 39), session("e", 40), session("f", 7 * 24), session("g", 8 * 24), session("old", 900, { pinned: true })], NOW);
    expect(groups).toEqual([
      { name: "Pinned", ids: ["old"] }, { name: "Today", ids: ["a", "b"] }, { name: "Yesterday", ids: ["c", "d"] },
      { name: "Last 7 days", ids: ["e", "f"] }, { name: "Older", ids: ["g"] },
    ]);
  });
  test("one without a date, or from a clock ahead of this one, is today's", () => {
    expect(groupSessions([session("a", -2), { ...session("b"), updated_at: "" }], NOW)).toEqual([{ name: "Today", ids: ["a", "b"] }]);
  });
  test("held, nothing changes place: what is gone goes and what is new is on top", () => {
    const before = [{ name: "Pinned", ids: ["p"] }, { name: "Yesterday", ids: ["a", "b"] }];
    expect(holdGroups(before, [session("b", 0), session("a", 30), session("p", 1)], NOW)).toEqual(before);
    expect(holdGroups(before, [session("new"), session("b", 20), session("p")], NOW)).toEqual([{ name: "Pinned", ids: ["p"] }, { name: "Today", ids: ["new"] }, { name: "Yesterday", ids: ["b"] }]);
  });
});

test("held, a further page goes below what is there and a pin into its group", () => {
  const before = [{ name: "Today", ids: ["a"] }, { name: "Older", ids: ["f", "open"] }];
  const now = [session("a", 1), session("b", 2), session("c", 20), session("f", 200), session("g", 300), session("open", 900), session("p", 500, { pinned: true })];
  expect(holdGroups(before, now, NOW)).toEqual([
    { name: "Pinned", ids: ["p"] }, { name: "Today", ids: ["a", "b"] }, { name: "Yesterday", ids: ["c"] }, { name: "Older", ids: ["f", "g", "open"] },
  ]);
});

test("replies and background jobs by session; one that waits for the person is not worked on", () => {
  const sessions = [session("a", 0, { working: true }), session("b", 0, { working: true, asking: true }), session("c"), session("d")];
  const works = workNow(sessions, [job("j1", "c"), job("j2", "elsewhere"), job("j3", "c", { status: "done" }), job("j4", "a")]);
  expect([...works]).toEqual([["a", { reply: true, jobs: ["j4"] }], ["c", { reply: false, jobs: ["j1"] }]]);
});
