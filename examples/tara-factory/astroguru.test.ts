import { describe, expect, test } from "bun:test";
import { join } from "node:path";

import { compileApp, createAppHandler, signRequest } from "@tara/app-sdk";

import { lintAppDir } from "../../scripts/tara-lint";
import app from "./astroguru/app";

describe("AstroGuru Factory app", () => {
  const secret = "test-secret";
  const timestamp = 1_800_000_000;
  const appDir = join(import.meta.dir, "astroguru");

  test("passes tara lint and compiles to native actions", async () => {
    const report = await lintAppDir(appDir);
    expect(report.errors).toEqual([]);
    expect(report.artifact?.actions.map((action) => action.name)).toEqual(["astroguru_submit", "astroguru_reading"]);
    expect(report.artifact?.actions[0].ask_first).toBe(true);
    expect(report.artifact?.actions[0].show).toBe("reading.id");
    expect(report.artifact?.capabilities).toEqual(["identity", "storage"]);
  });

  test("the form saves to the person's storage and returns a reading with show", async () => {
    const store = new Map<string, Map<string, unknown>>();
    const handler = createAppHandler(app, {
      secret,
      now: () => timestamp,
      capability: async (capability, method, params, account) => {
        expect(capability).toBe("storage");
        const table = store.get(`${account}:${String(params.collection)}`) ?? new Map<string, unknown>();
        store.set(`${account}:${String(params.collection)}`, table);
        if (method === "put") {
          table.set(String(params.key), params.value);
          return { ok: true };
        }
        if (method === "get") return table.get(String(params.key)) ?? null;
        throw new Error(`unexpected storage method ${method}`);
      },
    });
    const call = async (action: string, input: Record<string, unknown>, account = "acct-1") => {
      const body = JSON.stringify(input);
      const signature = signRequest(secret, { appId: "astroguru", account, action, timestamp, body });
      const response = await handler(
        new Request(`http://127.0.0.1/v1/apps/astroguru/${action}`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-tara-app": "astroguru",
            "x-tara-account": account,
            "x-tara-action": action,
            "x-tara-timestamp": String(timestamp),
            "x-tara-signature": signature,
          },
          body,
        }),
      );
      return {
        status: response.status,
        body: (await response.json()) as {
          result?: { profile?: { sign: string }; reading?: { summary: string; id: string } };
          show?: { app: string; id: string };
          error?: string;
        },
      };
    };

    const saved = await call("submit", { name: "Nova", birthDate: "1995-08-24", birthPlace: "Bangkok" });
    expect(saved.status).toBe(200);
    expect(saved.body.result?.profile?.sign).toBe("Virgo");
    expect(saved.body.result?.reading?.summary).toContain("Virgo");
    expect(saved.body.show).toEqual({ app: "astroguru", id: saved.body.result?.reading?.id });
    expect(store.get("acct-1:profiles")?.get("acct-1")).toMatchObject({ name: "Nova", birthPlace: "Bangkok" });

    const again = await call("reading", {}, "acct-1");
    expect(again.status).toBe(200);
    expect(again.body.result?.reading?.summary).toContain("Virgo");

    // Another account has no profile and cannot see acct-1's data.
    const other = await call("reading", {}, "acct-2");
    expect(other.status).toBe(400);
    expect(other.body.error).toContain("No profile yet");

    // Bad input is refused.
    const bad = await call("submit", { name: "Nova", birthDate: "24/08/1995" }, "acct-3");
    expect(bad.status).toBe(400);
  });

  test("compiles to the portable artifact", () => {
    const artifact = compileApp(app);
    expect(artifact.format).toBe("tara.orbit.app/v1");
    expect(artifact.manifest.id).toBe("astroguru");
    expect(artifact.hash).toMatch(/^sha256:[0-9a-f]{64}$/);
  });
});
