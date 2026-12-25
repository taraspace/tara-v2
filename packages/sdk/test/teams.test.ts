import { describe, expect, it } from "bun:test";

import { createTaraChat, createTaraTeams, TaraError, TeamNoteChanged, type TeamNote } from "../src";

const note: TeamNote = { id: "n1", title: "Bread", markdown: "500 g flour", archived: false, updatedAt: "2026-12-25T10:00:00Z", version: 3, by: { id: "s", name: "Sam" }, byTara: true };

function teams(answer: () => Response) {
  const seen: { url: string; method: string; body: unknown }[] = [];
  const client = createTaraTeams({
    baseUrl: "http://core/",
    token: async () => "t",
    fetch: async (url, init) => {
      seen.push({ url, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined });
      return answer();
    },
  });
  return { client, seen };
}

describe("teams", () => {
  it("gives the current note to whoever saved from an old copy", async () => {
    const { client } = teams(() => Response.json({ error: "This note changed", note }, { status: 409 }));
    const failure = await client.updateNote("t1", "n1", { version: 2, markdown: "mine" }).catch((problem: unknown) => problem);
    expect(failure).toBeInstanceOf(TeamNoteChanged);
    expect((failure as TeamNoteChanged).status).toBe(409);
    expect((failure as TeamNoteChanged).note).toEqual(note);
  });

  it("keeps any other refusal plain", async () => {
    const { client } = teams(() => Response.json({ error: "A person may own at most 5 teams" }, { status: 409 }));
    const failure = await client.create("x", "red").catch((problem: unknown) => problem);
    expect(failure).not.toBeInstanceOf(TeamNoteChanged);
    expect(failure).toEqual(new TaraError(409, "A person may own at most 5 teams"));
  });

  it("sends the key with credit and takes an empty answer", async () => {
    const credit = teams(() => Response.json({ balance: 5 }));
    await credit.client.addCredit("t1", 2000, "k1");
    expect(credit.seen).toEqual([{ url: "http://core/v1/teams/t1/credit", method: "POST", body: { amount: 2000, key: "k1" } }]);
    const empty = teams(() => new Response(null, { status: 204 }));
    expect(await empty.client.leave("a/b")).toBeUndefined();
    expect(empty.seen[0]!.url).toBe("http://core/v1/teams/a%2Fb/leave");
  });

  it("asks for a team's sessions only when a team is named", async () => {
    const urls: string[] = [];
    const chat = createTaraChat({ baseUrl: "", token: async () => "t", fetch: async (url) => (urls.push(url), Response.json({ chats: [] })) });
    await chat.list();
    await chat.list("", undefined, "t1");
    expect(urls).toEqual(["/v1/chats?q=", "/v1/chats?q=&team=t1"]);
  });
});
