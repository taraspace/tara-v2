import { describe, expect, test } from "bun:test";

import { agentFrom, blankForm, changesTeam, withOffset } from "@/lib/team/client";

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
});
