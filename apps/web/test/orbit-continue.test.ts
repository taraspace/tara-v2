import { expect, test } from "bun:test";
import type { ChatJob } from "@tara/sdk";

import type { Item } from "@/lib/calendar/client";
import { goingOn } from "@/lib/orbit/continue";

const now = Date.parse("2027-01-01T09:00:00Z");
const at = (minutes: number) => new Date(now + minutes * 60_000).toISOString();
const job = (id: string, status: ChatJob["status"], started: number): ChatJob => ({ id, chat: `chat-${id}`, title: `Chat ${id}`, turn: "t", call: "c", tool: "run_code", arguments: "{}", status, stopping: false, pending: true, reply: null, seen: false, result: null, started_at: at(started), ended_at: null });
const event = (id: string, starts: number, more: Partial<Item> = {}): Item => ({ id, source: "event", title: id, notes: "", startsAt: at(starts), endsAt: at(starts + 30), status: "confirmed", mine: true, response: null, organizer: "", guests: [], ...more });
const note = (id: string, updated: number, archived = false) => ({ id, title: id, preview: "words", archived, updatedAt: at(updated) });

test("nothing going on shows nothing", () => {
  expect(goingOn({ jobs: [], events: [], notes: [] }, now)).toEqual([]);
});

test("running work, then the next event, then the newest note, three at most", () => {
  const found = goingOn({ jobs: [job("old", "done", -50), job("a", "running", -4)], events: [event("later", 300), event("soon", 40)], notes: [note("older", -60), note("newest", -10)] }, now);
  expect(found.map(({ key }) => key)).toEqual(["job:a", "event:soon", "note:newest"]);
  expect(found[0]).toMatchObject({ chat: "chat-a", when: "4 min" });
  expect(found[1]!.about).toBe("Starts in 40 min");
});

test("leaves out what is over, cancelled, not accepted, far away, archived or old", () => {
  expect(goingOn({
    jobs: [job("a", "failed", -4)],
    events: [event("over", -60), event("off", 10, { status: "cancelled" }), event("asked", 10, { mine: false, response: "pending" }), event("far", 60 * 30)],
    notes: [note("archived", -5, true), note("old", -60 * 24 * 20)],
  }, now)).toEqual([]);
});

test("an event that has begun and not ended is happening now", () => {
  expect(goingOn({ jobs: [], events: [event("call", -10)], notes: [] }, now)[0]!.about).toBe("Happening now");
});

test("several jobs are one card", () => {
  const found = goingOn({ jobs: [job("a", "running", -9), job("b", "running", -2)], events: [], notes: [] }, now);
  expect(found).toHaveLength(1);
  expect(found[0]).toMatchObject({ chat: "chat-b", about: "Tara is working on 2 things" });
});
