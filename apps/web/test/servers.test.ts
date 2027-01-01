import { expect, test } from "bun:test";

import { byMonthEnd, costFor, data, health, howLong, lasts, money, portRule, signIn, size, stateOf } from "@/lib/servers/client";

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

test("costs are said before they are spent", () => {
  expect([costFor({ priceUsd: 14 }, 24).toFixed(2), costFor({ priceUsd: 14 }, 9999)]).toEqual(["0.45", 14]);
  expect([money(0.0188), money(0.24), money(14), money(0)]).toEqual(["$0.019", "$0.24", "$14.00", "$0.00"]);
  const server = { status: "active" as const, priceUsd: 14, monthUsd: 7, extraUsd: 0 };
  // One day left: what is spent and that day. A whole month never costs over its price, apart from extra data.
  expect(byMonthEnd(server, new Date("2027-01-31T00:00:00Z"))).toBeCloseTo(7.45, 2);
  expect(byMonthEnd({ ...server, monthUsd: 19, extraUsd: 5 }, new Date("2027-01-02T00:00:00Z"))).toBe(19);
  expect(byMonthEnd({ ...server, status: "suspended" }, new Date("2027-01-02T00:00:00Z"))).toBe(7);
  expect([lasts(0), lasts(1.5), lasts(30), lasts(72), lasts(2000)]).toEqual(["is used up", "lasts about 1 hour", "lasts about 30 hours", "lasts about 3 days", "lasts about 2 months"]);
  expect([data(0), data(0.4), data(900), data(2048), data(3200)]).toEqual(["0 GB", "410 MB", "900 GB", "2 TB", "3.1 TB"]);
});

test("how a server is doing is said in words, the worst thing first", () => {
  const server = { status: "active" as const, power: "running", taraAccess: true, trafficGb: 1, trafficLimitGb: 2048 };
  const live = { docker: true, containers: [{ name: "shop", image: "a", state: "running", status: "Up" }], memory: { usedMb: 400, totalMb: 900 }, disk: { usedMb: 1, totalMb: 100 } };
  expect(health(server, live)).toMatchObject({ tone: "good", title: "Running well" });
  expect(health(server, { ...live, memory: { usedMb: 850, totalMb: 900 } })).toMatchObject({ tone: "bad", fix: true });
  expect(health(server, { ...live, containers: [{ ...live.containers[0], state: "exited" }] }).says).toBe("shop is not running.");
  expect(health({ ...server, trafficGb: 2048 }, live).title).toBe("Over its data");
  expect(health({ ...server, taraAccess: false }).tone).toBe("good");
  expect(health({ ...server, power: "stopped" }).tone).toBe("off");
  expect(health({ ...server, status: "suspended" }).tone).toBe("bad");
});

test("a server of their own is read from how people write it down", () => {
  expect(signIn("root@203.0.113.5")).toEqual({ address: "203.0.113.5", user: "root", port: 22 });
  expect(signIn(" ssh -p 2222 me@vps.example.com ")).toEqual({ address: "vps.example.com", user: "me", port: 2222 });
  expect(signIn("me@vps.example.com:2200")?.port).toBe(2200);
  expect(signIn("203.0.113.5")?.user).toBe("root");
  for (const bad of ["", "root@", "ssh -i key root@1.1.1.1", "a b", "root@1.1.1.1:99999", "root@1.1.1.1;id"]) expect(signIn(bad)).toBeNull();
});

test("their own server is never said to cost or to be over its data", () => {
  const own = { status: "active" as const, power: null, taraAccess: true, trafficGb: 0, trafficLimitGb: 0, own: true };
  expect(health({ ...own, setup: "mkdir" }).title).toBe("Not connected yet");
  expect(health({ ...own, setup: null }, { docker: false, containers: [] }).title).toBe("Running well");
});
