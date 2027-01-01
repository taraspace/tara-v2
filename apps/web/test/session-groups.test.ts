import { describe, expect, test } from "bun:test";
import type { ChatJob, ChatSummary } from "@tara/sdk";

import { clock, endOf, groupSessions, holdGroups, shortAgo, workNow } from "@/lib/workspace/session-groups";

const NOW = new Date(2027, 0, 10, 15, 0).getTime();
const HOUR = 3_600_000;
const session = (id: string, hours = 0, more: Partial<ChatSummary> = {}): ChatSummary => ({ id, title: `About ${id}`, updated_at: new Date(NOW - hours * HOUR).toISOString(), working: false, asking: false, ...more });
const job = (id: string, chat: string, more: Partial<ChatJob> = {}): ChatJob => ({ id, chat, title: "", turn: "t", call: "c", tool: "run_code", arguments: "{}", status: "running", stopping: false, pending: false, reply: null, seen: false, result: null, started_at: new Date(NOW - HOUR).toISOString(), ended_at: null, ...more });
const none = new Set<string>();

describe("sessions by day", () => {
  test("pinned first whatever their date, then by the calendar and not by hours", () => {
    const groups = groupSessions([session("a", 1), session("b", 14), session("c", 16), session("d", 39), session("e", 40), session("f", 7 * 24), session("g", 8 * 24), session("old", 900, { pinned: true })], none, NOW);
    expect(groups).toEqual([
      { name: "Pinned", ids: ["old"] }, { name: "Today", ids: ["a", "b"] }, { name: "Yesterday", ids: ["c", "d"] },
      { name: "Last 7 days", ids: ["e", "f"] }, { name: "Older", ids: ["g"] },
    ]);
  });
  test("one without a date, or from a clock ahead of this one, is today's", () => {
    expect(groupSessions([session("a", -2), { ...session("b"), updated_at: "" }], none, NOW)).toEqual([{ name: "Today", ids: ["a", "b"] }]);
  });
  test("what is shown elsewhere is left out", () => {
    expect(groupSessions([session("a"), session("b")], new Set(["a"]), NOW)).toEqual([{ name: "Today", ids: ["b"] }]);
  });
  test("held, nothing changes place: what is gone goes and what is new is on top", () => {
    const before = [{ name: "Pinned", ids: ["p"] }, { name: "Yesterday", ids: ["a", "b"] }];
    expect(holdGroups(before, [session("b", 0), session("a", 30), session("p", 1)], none, NOW)).toEqual(before);
    expect(holdGroups(before, [session("new"), session("b", 20), session("p")], none, NOW)).toEqual([{ name: "Pinned", ids: ["p"] }, { name: "Today", ids: ["new"] }, { name: "Yesterday", ids: ["b"] }]);
  });
});

test("held, a further page goes below what is there and a pin into its group", () => {
  const before = [{ name: "Today", ids: ["a"] }, { name: "Older", ids: ["f", "open"] }];
  const now = [session("a", 1), session("b", 2), session("c", 20), session("f", 200), session("g", 300), session("open", 900), session("p", 500, { pinned: true })];
  expect(holdGroups(before, now, none, NOW)).toEqual([
    { name: "Pinned", ids: ["p"] }, { name: "Today", ids: ["a", "b"] }, { name: "Yesterday", ids: ["c"] }, { name: "Older", ids: ["f", "g", "open"] },
  ]);
});

describe("working now", () => {
  test("replies and background jobs of these sessions, the newest first; one that waits for the person is not work", () => {
    const sessions = [session("a", 0, { working: true, work: { turn: "t1", since: new Date(NOW - 5000).toISOString(), doing: "web_search" } }), session("b", 0, { working: true, asking: true }), session("c")];
    const works = workNow(sessions, [job("j1", "c"), job("j2", "elsewhere"), job("j3", "c", { status: "done" })]);
    expect(works.map((work) => [work.key, work.chat, work.job])).toEqual([["a", "a", undefined], ["job:j1", "c", "j1"]]);
    expect(works.map((work) => work.step)).toEqual(["Web search", "Run code, in the background"]);
    expect(works[0].since).toBe(NOW - 5000);
  });
  test("a reply that failed is never called done, and one that asks says nothing", () => {
    const [work] = workNow([session("a", 0, { working: true })], []);
    expect(endOf(work, [session("a")], [])).toBe("done");
    expect(endOf(work, [session("a", 0, { failed: true })], [])).toBe("failed");
    expect(endOf(work, [session("a", 0, { asking: true })], [])).toBeNull();
    expect(endOf(work, [], [])).toBeNull();
    const [running] = workNow([session("c")], [job("j", "c")]);
    expect(endOf(running, [session("c")], [job("j", "c", { status: "failed" })])).toBe("failed");
    expect(endOf(running, [session("c")], [job("j", "c", { status: "stopped" })])).toBeNull();
  });
});

test("times in the least room", () => {
  expect([0, 0.2, 3, 50].map((hours) => shortAgo(session("a", hours).updated_at, NOW))).toEqual(["now", "12m", "3h", "2d"]);
  expect(shortAgo("", NOW)).toBe("");
  expect([42_000, 728_000, 3_723_000, -5, NaN].map(clock)).toEqual(["0:42", "12:08", "1:02:03", "0:00", "0:00"]);
});
