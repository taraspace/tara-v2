import { describe, expect, test } from "bun:test";

import { authorization, tokenKeeper } from "@/lib/core";

const made = (name: string, seconds?: number) => `h.${btoa(JSON.stringify({ sub: name, ...(seconds ? { iat: 1000, exp: 1000 + seconds } : {}) })).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_")}.s`;

function setup(seconds?: number) {
  let time = 0;
  let asked = 0;
  const keeper = tokenKeeper(async () => made(`token-${++asked}`, seconds), () => time);
  return { keeper, asked: () => asked, at: (ms: number) => { time = ms; } };
}

describe("the shared sign-in token", () => {
  test("many calls at once ask for it once", async () => {
    const { keeper, asked } = setup(600);
    const all = await Promise.all(Array.from({ length: 16 }, () => keeper.get()));
    expect(new Set(all).size).toBe(1);
    expect(asked()).toBe(1);
  });

  test("it is kept until a minute before it ends", async () => {
    const { keeper, asked, at } = setup(600);
    await keeper.get();
    at(539_000);
    await keeper.get();
    expect(asked()).toBe(1);
    at(540_000);
    await keeper.get();
    expect(asked()).toBe(2);
  });

  test("one that does not say how long it lasts is not kept", async () => {
    const { keeper, asked } = setup();
    await keeper.get();
    await keeper.get();
    expect(asked()).toBe(2);
  });

  test("a failure is not kept", async () => {
    let fail = true;
    const keeper = tokenKeeper(async () => { if (fail) throw new Error("signed out"); return made("ok", 600); }, () => 0);
    expect(keeper.get()).rejects.toThrow("signed out");
    await Promise.resolve();
    fail = false;
    await new Promise((resolve) => setTimeout(resolve));
    expect(await keeper.get()).toBe(made("ok", 600));
  });

  test("forgetting while one is on its way does not keep the old account's token", async () => {
    const answers: ((token: string) => void)[] = [];
    const keeper = tokenKeeper(() => new Promise((resolve) => answers.push(resolve)), () => 0);
    const before = keeper.get();
    keeper.forget();
    const after = keeper.get();
    answers[1](made("new", 600));
    answers[0](made("old", 600));
    expect(await before).toBe(made("old", 600));
    expect(await after).toBe(made("new", 600));
    expect(await keeper.get()).toBe(made("new", 600));
  });

  test("a call already stopped asks for nothing", async () => {
    let asked = 0;
    const fetcher = async () => { asked++; return Response.json({ token: "t" }); };
    expect(authorization(fetcher, AbortSignal.abort())).rejects.toThrow();
    expect(asked).toBe(0);
    expect(await authorization(fetcher)).toEqual({ authorization: "Bearer t" });
  });
});
