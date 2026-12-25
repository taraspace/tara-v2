import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { TEAM_COLOURS, type ChatMessage, type ChatSummary, type TaraChat, type TeamNote, type TeamsList } from "@tara/sdk";

import { linksOf } from "@/lib/orbit/opens";
import { APP_IDS, isApp, searchApps, TEAM_APPS } from "@/lib/orbit/apps";
import { teamWorld } from "@/lib/teams/map";
import { newest, theirs } from "@/lib/teams/notes";
import { eventWords, noticeWords, units } from "@/lib/teams/words";
import { createPanelStore } from "@/stores/panel-store";
import { createTeamStore, placeAfter } from "@/stores/team-store";
import { createWorkspaceStore } from "@/stores/workspace-store";

function memory() {
  const items = new Map<string, string>();
  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  };
}
function later<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}
const settled = () => new Promise((resolve) => setTimeout(resolve, 5));

const bakery = { id: "b", name: "Bakery", colour: "orange" };
const list = (...teams: { id: string; name: string; colour: string }[]): TeamsList => ({ open: true, teams: teams.map((team) => ({ ...team, role: "member", members: 2 })), waiting: [] });
const controls = async () => ({ models: null, webSearch: true, fellows: false, fellowsEach: 3, fellowsEvery: 15 });

describe("the place a person is in", () => {
  test("is Personal once the team is gone or teams are closed to them", () => {
    expect(placeAfter(bakery, list(bakery))).toEqual(bakery);
    expect(placeAfter(bakery, list())).toBeNull();
    expect(placeAfter(bakery, { ...list(bakery), open: false })).toBeNull();
    expect(placeAfter(null, list(bakery))).toBeNull();
  });

  test("is remembered for each account, and forgotten when the team is gone", async () => {
    const storage = memory();
    let teams = list(bakery);
    const store = createTeamStore({ list: async () => teams, controls }, () => storage);
    store.getState().start("u1");
    await settled();
    expect(store.getState().place).toBeNull();
    store.getState().go(bakery);
    expect(store.getState().left).toBe(1);

    const again = createTeamStore({ list: async () => teams, controls }, () => storage);
    again.getState().start("u1");
    expect(again.getState().place).toEqual(bakery);
    again.getState().start("u2");
    expect(again.getState().place).toBeNull();

    await settled();
    teams = list();
    await store.getState().load();
    expect(store.getState().place).toBeNull();
    // Removed while looking at it: taken to a new session.
    expect(store.getState().left).toBe(2);
    expect(storage.items.size).toBe(0);
  });

  test("follows the chat being opened, but never to a team the person is not in", async () => {
    const store = createTeamStore({ list: async () => list(bakery), controls }, () => undefined);
    store.getState().start("u1");
    await settled();
    store.getState().follow("nope");
    expect(store.getState().place).toBeNull();
    store.getState().follow(bakery);
    expect(store.getState().place).toEqual(bakery);
    store.getState().follow(null);
    expect([store.getState().place, store.getState().left]).toEqual([null, 0]);
  });

  test("an old list landing late does not undo a newer one", async () => {
    const answers = [later<TeamsList>(), later<TeamsList>()];
    let asked = 0;
    const store = createTeamStore({ list: () => answers[asked++]!.promise, controls }, () => undefined);
    store.getState().start("u1");
    void store.getState().load();
    answers[1]!.resolve(list(bakery));
    await settled();
    answers[0]!.resolve(list());
    await settled();
    expect(store.getState().teams.map((team) => team.id)).toEqual(["b"]);
  });

  test("sessions of the place left behind do not land in the new one", async () => {
    let place: typeof bakery | null = bakery;
    const asked: (string | undefined)[] = [];
    const slow = later<ChatSummary[]>();
    const session = (id: string) => ({ id, title: id, updated_at: "", working: false, asking: false });
    const api = {
      list: (_search: string, _signal: AbortSignal | undefined, team?: string) => {
        asked.push(team);
        return team ? slow.promise : Promise.resolve([session("mine")]);
      },
      read: async (id: string) => ({ id, title: id, messages: [], turns: [] }),
    } as unknown as TaraChat;
    const storage = memory();
    const store = createWorkspaceStore({ api, models: async () => [], storage: () => storage, place: () => place });
    store.getState().setViewer({ status: "user", user: { id: "u1", name: "D", email: "d@example.com", image: null } });
    place = null;
    store.getState().moved(true);
    await settled();
    slow.resolve([session("teams")]);
    await settled();
    expect(asked).toEqual(["b", undefined]);
    expect(store.getState().sessions.map((one) => one.id)).toEqual(["mine"]);
  });
});

test("going to a team and back gives exactly the personal apps and pictures that were open", () => {
  const store = createPanelStore(() => undefined, () => undefined);
  const picture = { id: "p", url: "data:image/png;base64,p", name: "p" };
  store.getState().enter("s1");
  store.getState().launch("paint");
  store.getState().launch("notes");
  store.getState().setNote("n1");
  store.getState().attach(picture);
  store.getState().stash();
  expect(store.getState().attached).toEqual([]);
  // Nothing done while in the team touches them.
  store.getState().enter("team-session");
  store.getState().adopt("team-session");
  store.getState().unstash();
  store.getState().enter(null);
  const { tabs, active, note, attached, session } = store.getState();
  expect({ tabs, active, note, attached, session }).toEqual({ tabs: ["paint", "notes"], active: "notes", note: "n1", attached: [picture], session: null });
});

describe("the team's Brain on the map", () => {
  const person = (id: string, role: "member" | "left" = "member") => ({ id, name: id.toUpperCase(), image: null, role });
  const session = (id: string, who: string, touched: string[] = [], working = false) => ({ id, who, title: id, summary: "", updatedAt: "", working, mine: false, touched });

  test("joins people to their sessions and sessions to the notes they touched", () => {
    const { nodes, edges } = teamWorld({ people: [person("p1"), person("p2")], fellows: [], sessions: [session("s1", "p1", ["n1"], true), session("s2", "p2")], notes: [{ id: "n1", title: "Plan" }] });
    expect(nodes.map((node) => node.id)).toEqual(["p1", "p2", "s1", "s2", "n1"]);
    expect(edges.map((edge) => [edge.source, edge.target])).toEqual([["p1", "s1"], ["s1", "n1"], ["p2", "s2"]]);
    expect(nodes.filter((node) => node.busy).map((node) => node.id)).toEqual(["s1"]);
    expect(nodes.find((node) => node.id === "s1")?.color).toBe(nodes.find((node) => node.id === "p1")!.color!);
  });

  test("never joins to something that is not there, which would stop the map", () => {
    const { edges } = teamWorld({ people: [], fellows: [], sessions: [session("s1", "gone", ["archived"])], notes: [] });
    expect(edges).toEqual([]);
  });

  test("ten people get ten colours", () => {
    const people = Array.from({ length: 10 }, (_, index) => person(`p${index}`));
    expect(new Set(teamWorld({ people, sessions: [], fellows: [], notes: [] }).nodes.map((node) => node.color)).size).toBe(10);
  });
});

test("a note that moved on while being written is told, and an older answer never wins", () => {
  const note = (version: number) => ({ version }) as TeamNote;
  expect(theirs({ base: 2 }, note(2))).toBeNull();
  expect(theirs({ base: 2 }, note(2), note(3))?.version).toBe(3);
  expect(theirs({ base: 0 }, note(3))).toBeNull();
  expect(newest(note(4), null, note(3))?.version).toBe(4);
});

describe("team colours", () => {
  const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
  const tokens = readFileSync(new URL("../../../packages/ui/src/tokens.css", import.meta.url), "utf8");
  const light = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255).map((part) => (part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  const contrast = (a: string, b: string) => (Math.max(light(a), light(b)) + 0.05) / (Math.min(light(a), light(b)) + 0.05);
  const surfaces = (selector: string) => {
    const block = tokens.slice(tokens.search(new RegExp(`^\\${selector} \\{`, "m"))).split("}")[0]!;
    return ["background", "card", "popover", "sidebar"].map((name) => new RegExp(`--${name}: (#[0-9A-Fa-f]{6});`).exec(block)![1]!);
  };

  test("read at 4.5:1 or better in light and dark, as text and under text", () => {
    for (const [theme, prefix] of [[".dark", ""], [".light", ".light "]] as const) {
      for (const colour of TEAM_COLOURS) {
        const rule = new RegExp(`^${prefix.replace(".", "\\.")}\\[data-team-colour="${colour}"\\] \\{ --accent: (#\\w{6}); --accent-foreground: (#\\w{6}); --ring: (#\\w{6}); \\}`, "m").exec(css);
        expect(rule).not.toBeNull();
        const [, accent, on] = rule!;
        for (const surface of surfaces(theme)) expect(contrast(accent!, surface)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(on!, accent!)).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});

describe("words", () => {
  test("say who did what", () => {
    const say = (kind: string, detail: Record<string, unknown> = {}) => eventWords({ by: "Sam", kind, detail });
    expect(say("credit", { amount: 5000 })).toBe("Sam added $5.00");
    expect(say("member_limit", { name: "Alex", limit: null })).toBe("Sam set Alex's monthly limit to no limit");
    expect(say("role", { name: "Alex", role: "admin" })).toBe("Sam made Alex an admin");
    expect(say("control", { control: "webSearch", value: false })).toBe("Sam turned web search off");
    expect(say("control", { control: "models", value: null })).toBe("Sam allowed all models");
    expect(say("handover_asked", { kind: "take", name: "Sam" })).toBe("Sam asked to take over the team");
    expect(say("something_new")).toBe("Sam something new");
    for (const kind of ["created", "renamed", "closed", "opened", "invited", "invite_cancelled", "joined", "left", "removed", "handover_done", "handover_refused", "handover_cancelled", "team_limit", "note_archived", "note_restored"]) {
      expect(say(kind)).not.toContain("_");
    }
  });

  test("tell a person in one sentence", () => {
    const team = bakery;
    expect(noticeWords({ team, kind: "removed", detail: {} })).toBe("You were removed from Bakery.");
    expect(noticeWords({ team, kind: "credit_low", detail: {} })).toBe("Bakery is almost out of credit.");
    expect(noticeWords({ team, kind: "new_kind", detail: {} })).toBe("Something changed in Bakery.");
  });

  test("read dollars as whole units", () => {
    expect([units("5"), units("$0.25"), units("1.005"), units(".5"), units("1,5"), units("-1"), units("")]).toEqual([5000, 250, 1005, 500, null, null, null]);
  });
});

test("a team note made in a reply can be opened on a phone", () => {
  const message = { id: "1", turn: "t", role: "assistant", text: "", tools: [], at: "", opens: [{ app: "team-notes", id: "n1" }] } as ChatMessage;
  expect(linksOf(message, [message])).toEqual([{ app: "team-notes", id: "n1", title: "Team notes" }]);
});

test("a team's Orbit opens on its Brain and keeps its own tabs", () => {
  const store = createTeamStore({ list: async () => ({ open: false, teams: [], waiting: [] }), controls: async () => { throw new Error("not asked"); } }, () => undefined);
  store.getState().go({ id: "t1", name: "Rocket", colour: "orange" });
  expect([store.getState().tabs, store.getState().active]).toEqual([["brain"], "brain"]);
  store.getState().showNote("n1");
  store.getState().launch("team-people");
  store.getState().launch("brain");
  expect(store.getState().tabs).toEqual(["brain", "notes", "team-people"]);
  store.getState().closeTab("brain");
  expect(store.getState().active).toBe("team-people");
  // Looking at another app does not lose the note that was open.
  expect(store.getState().note).toBe("n1");
  store.getState().closeAll();
  expect([store.getState().tabs, store.getState().active]).toEqual([[], null]);
  // Another team starts afresh.
  store.getState().launch("notes");
  store.getState().go({ id: "t2", name: "Comet", colour: "blue" });
  expect([store.getState().tabs, store.getState().note]).toEqual([["brain"], null]);
});

test("a team is offered only its own apps, and Personal never the team's", () => {
  expect(searchApps("", TEAM_APPS)).toEqual([...TEAM_APPS]);
  expect(searchApps("calendar", TEAM_APPS)).toEqual([]);
  expect(APP_IDS.filter((app) => app.startsWith("team-"))).toEqual([]);
  // Nor can one be opened there by an answer from the server or a saved view.
  expect(isApp("team-credit")).toBe(false);
});

test("a Fellow on the map hangs from its maker, and the shared one from nobody", () => {
  const fellow = { icon: "bot", summary: "Calm", on: true, working: false, mine: true };
  const { nodes, edges } = teamWorld({
    people: [{ id: "p1", name: "Lee", image: null, role: "member" }], sessions: [], notes: [{ id: "n1", title: "Plan" }],
    fellows: [{ ...fellow, id: "f1", who: null, name: "Bao", touched: ["n1"] }, { ...fellow, id: "f2", who: "p1", name: "Scout", touched: [] }],
  });
  expect(edges.map((edge) => [edge.source, edge.target])).toEqual([["f1", "n1"], ["p1", "f2"]]);
  const color = (id: string) => nodes.find((node) => node.id === id)?.color;
  expect([nodes.filter((node) => node.kind === "fellow").length, color("f1"), color("f2") === color("p1")]).toEqual([2, "--accent", true]);
});

test("the activity list says what was done to a Fellow, never what it was told", () => {
  const say = (kind: string, detail: Record<string, unknown>) => eventWords({ by: "Sam", kind, detail });
  expect(say("fellow_made", { name: "Bao", shared: true })).toBe("Sam made the team’s Fellow Bao");
  expect(say("fellow_paused", { name: "Scout", shared: false })).toBe("Sam paused the Fellow Scout");
  expect(say("control", { control: "fellows", value: true })).toBe("Sam turned Fellows on");
});
