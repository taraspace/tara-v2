import { expect, test } from "bun:test";

import { buses, coming, day, summary, type Ride } from "@/lib/myanmar/client";

const stop = { id: "#1", name: "လှည်းတန်း", sounds_like: "Hle Tan" };
const ride = (bus: string, km: number): Ride => ({ bus, towards: stop, takes_card: true, walk_to_stop_m: 0, get_on: stop, get_off: stop, stops: 3, km });

test("buses that do the same are named together", () => {
  expect(buses({ bus: "36" })).toBe("36");
  expect(buses({ bus: "36", or_bus: ["37"] })).toBe("36 or 37");
  expect(buses({ bus: "36", or_bus: ["37", "104"] })).toBe("36, 37 or 104");
});

test("a journey in one line", () => {
  expect(summary({ changes: 0, stops: 1, rides: [ride("36", 1.25)], walk_at_end_m: 0 })).toBe("No change · 1 stop · about 1.3 km");
  expect(summary({ changes: 1, stops: 20, rides: [ride("36", 8), ride("2", 4.4)], walk_at_end_m: 0 })).toBe("1 change · 20 stops · about 12 km");
});

test("the data's date, and nothing when there is none", () => {
  expect(day("2026-11-20")).toBe("20 Nov 2026");
  expect([day(undefined), day("soon")]).toEqual([null, null]);
});

test("holidays still to come, or the whole year once it is over", () => {
  const entries = ["2027-01-04", "2027-04-13"].map((id) => ({ id, title: id }));
  expect(coming(entries, "2027-01-05").map((entry) => entry.id)).toEqual(["2027-04-13"]);
  expect(coming(entries, "2027-12-31")).toHaveLength(2);
});
