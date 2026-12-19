import { describe, expect, test } from "bun:test";

import { agentFrom, blankForm, changesTeam, formFrom, localInput, withOffset } from "@/lib/team/client";

describe("TaraTeam", () => {
  test("a moment typed in the browser keeps its offset", () => {
    expect(withOffset("2026-12-24T09:00", -420)).toBe("2026-12-24T09:00:00+07:00");
    expect(withOffset("2026-12-24T09:00", 300)).toBe("2026-12-24T09:00:00-05:00");
    expect(withOffset("2026-12-24T09:00", -330)).toBe("2026-12-24T09:00:00+05:30");
    expect(withOffset("tomorrow", 0)).toBeNull();
  });

  test("the form becomes the create action's arguments, or says what is missing", () => {
    const form = { ...blankForm("m"), name: " Brief ", brief: "Sum up my day", zone: "Asia/Bangkok" };
    expect(agentFrom(form)).toEqual({ agent: { name: "Brief", brief: "Sum up my day", model: "m", trigger: "cron", cron: "0 8 * * *", zone: "Asia/Bangkok" } });
    expect(agentFrom({ ...form, kind: "every", hours: "2" })).toEqual({ agent: { name: "Brief", brief: "Sum up my day", model: "m", trigger: "every", everySeconds: 7200 } });
    expect(agentFrom({ ...form, kind: "event", topic: "calendar.invite" })).toMatchObject({ agent: { trigger: "event", topic: "calendar.invite" } });
    for (const broken of [{ name: "" }, { brief: " " }, { model: "" }, { kind: "every" as const, hours: "0.1" }, { kind: "once" as const, at: "" }, { cron: "" }]) {
      expect(agentFrom({ ...form, ...broken })).toHaveProperty("problem");
    }
  });

  test("only changes by Tara refresh the list", () => {
    expect([changesTeam("team_create_agent"), changesTeam("team_run_agent"), changesTeam("team_list_runs")]).toEqual([true, true, false]);
  });

  test("editing starts from what is saved, and saving sends the same trigger back", () => {
    const saved = {
      agentId: "a1", chatId: "c1", name: "Brief", brief: "Sum up my day", model: "m", enabled: true, pausedReason: null, failures: 0,
      nextRunAt: null, createdAt: "", updatedAt: "",
    };
    const cron = formFrom({ ...saved, trigger: { kind: "cron", cron: "0 9 * * 1-5", zone: "Asia/Yangon" } });
    expect(agentFrom(cron)).toEqual({ agent: { name: "Brief", brief: "Sum up my day", model: "m", trigger: "cron", cron: "0 9 * * 1-5", zone: "Asia/Yangon" } });
    const every = formFrom({ ...saved, trigger: { kind: "every", seconds: 5400 } });
    expect(agentFrom(every)).toMatchObject({ agent: { trigger: "every", everySeconds: 5400 } });
    const event = formFrom({ ...saved, trigger: { kind: "event", topic: "calendar.invite" } });
    expect(agentFrom(event)).toMatchObject({ agent: { trigger: "event", topic: "calendar.invite" } });
    const at = "2026-12-24T02:00:00.000Z";
    const once = formFrom({ ...saved, trigger: { kind: "once", at } });
    expect(once.at).toBe(localInput(at));
    const back = agentFrom(once);
    expect("agent" in back && back.agent.trigger === "once" ? new Date(back.agent.at).toISOString() : null).toBe(at);
    expect(localInput(null)).toBe("");
  });
});
