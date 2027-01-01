import { expect, test } from "bun:test";

import { howLong, portRule, size, stateOf } from "@/lib/servers/client";

test("a server's state is said in plain words", () => {
  expect(stateOf({ status: "provisioning", power: null })).toEqual({ label: "Starting up", tone: "wait", busy: true });
  expect(stateOf({ status: "active", power: "running" }).tone).toBe("good");
  expect(stateOf({ status: "active", power: "stopped" })).toEqual({ label: "Stopped", tone: "off", busy: false });
  expect(stateOf({ status: "suspended", power: "stopped" }).tone).toBe("bad");
});

test("sizes, times and ports", () => {
  expect([size(365), size(2193), size(38_608)]).toEqual(["365 MB", "2.1 GB", "38 GB"]);
  expect([howLong(20), howLong(7260), howLong(200_000)]).toEqual(["1m", "2h 1m", "2d 7h"]);
  expect(portRule("443")?.toPort).toBe(443);
  expect(portRule("8000-8010")?.fromPort).toBe(8000);
  for (const bad of ["", "0", "70000", "90-80", "80;ls"]) expect(portRule(bad)).toBeNull();
});
