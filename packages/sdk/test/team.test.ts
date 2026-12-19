import { describe, expect, it } from "bun:test";

import { createTaraTeam, describeTeamTrigger, TaraError, teamTriggerInput } from "../src";

type Seen = { url: string; method?: string; headers: Headers; body: unknown };

function team(answer: (seen: Seen) => Response) {
  const seen: Seen[] = [];
  const client = createTaraTeam({
    baseUrl: "http://core/",
    token: async () => "t",
    fetch: async (url, init) => {
      const call = { url: String(url), method: init?.method, headers: new Headers(init?.headers), body: init?.body ? JSON.parse(String(init.body)) : undefined };
      seen.push(call);
      return answer(call);
    },
  });
  return { client, seen };
}

describe("team", () => {
  it("makes an agent through the team app, with the person's yes and a request key", async () => {
    const { client, seen } = team(() => Response.json({ result: { agentId: "a1", name: "Brief" } }));
    const made = await client.create({ name: "Brief", brief: "Sum up my day", model: "m", trigger: "cron", cron: "0 8 * * *", zone: "Asia/Bangkok" }, { yes: true, key: "k1" });
    expect(made.agentId).toBe("a1");
    const [call] = seen;
    expect(call.url).toBe("http://core/v1/apps/team/create");
    expect(call.method).toBe("POST");
    expect(call.headers.get("authorization")).toBe("Bearer t");
    expect(call.headers.get("tara-confirm")).toBe("yes");
    expect(call.headers.get("idempotency-key")).toBe("k1");
    expect(call.body).toEqual({ name: "Brief", brief: "Sum up my day", model: "m", trigger: "cron", cron: "0 8 * * *", zone: "Asia/Bangkok" });
  });

  it("gives every call its own key when none is given, and no yes unless asked", async () => {
    const { client, seen } = team(() => Response.json({ result: { runId: "r", status: "queued" } }));
    await client.runNow("a1");
    await client.runNow("a1");
    expect(seen[0].headers.get("tara-confirm")).toBeNull();
    expect(seen[0].headers.get("idempotency-key")).not.toBe(seen[1].headers.get("idempotency-key"));
    expect(seen[0].body).toEqual({ agentId: "a1" });
  });

  it("reads agents and runs", async () => {
    const { client, seen } = team((call) =>
      Response.json({ result: call.url.endsWith("/list") ? { agents: [{ agentId: "a1" }] } : { chatId: "c", runs: [{ runId: "r1", status: "done" }] } }),
    );
    expect(await client.list()).toEqual([{ agentId: "a1" } as never]);
    expect((await client.runs("a1", 5)).runs[0].status).toBe("done");
    expect(seen[1].body).toEqual({ agentId: "a1", limit: 5 });
  });

  it("passes the core's refusal on", async () => {
    const { client } = team(() => Response.json({ error: { message: "An agent runs at most once every 15 minutes" } }, { status: 400 }));
    await expect(client.update("a1", { trigger: "cron", cron: "*/5 * * * *" }, { yes: true })).rejects.toEqual(
      new TaraError(400, "An agent runs at most once every 15 minutes"),
    );
  });

  it("writes triggers as the actions take them, and in words", () => {
    expect(teamTriggerInput({ kind: "every", seconds: 3600 })).toEqual({ trigger: "every", everySeconds: 3600 });
    expect(teamTriggerInput({ kind: "cron", cron: "@daily", zone: "UTC" })).toEqual({ trigger: "cron", cron: "@daily", zone: "UTC" });
    expect(() => teamTriggerInput({ kind: "once", at: null })).toThrow();
    expect(describeTeamTrigger({ kind: "every", seconds: 3600 })).toBe("every hour");
    expect(describeTeamTrigger({ kind: "every", seconds: 172800 })).toBe("every 2 days");
    expect(describeTeamTrigger({ kind: "every", seconds: 900 })).toBe("every 15 minutes");
    expect(describeTeamTrigger({ kind: "event", topic: "spaces.upload" })).toBe("on spaces.upload");
  });
});
