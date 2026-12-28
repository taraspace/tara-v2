import { describe, expect, test } from "bun:test";
import type { HiddenModels } from "@tara/sdk";

import { shownModels, withMaker, withModel, type Model } from "@/lib/chat/models";
import { createHiddenModelsStore } from "@/stores/hidden-models-store";

const models: Model[] = [{ id: "a1", owned_by: "A" }, { id: "a2", owned_by: "A" }, { id: "a3", owned_by: "A" }, { id: "b1", owned_by: "B" }];
const none: HiddenModels = { makers: [], models: [] };
const ids = (hidden: HiddenModels) => shownModels(models, hidden).map((model) => model.id);

describe("choosing what the picker shows", () => {
  test("one model, or a maker with all its models", () => {
    expect(ids(withModel(none, models, models[1], false))).toEqual(["a1", "a3", "b1"]);
    expect(ids(withMaker(none, models, "A", false))).toEqual(["b1"]);
    expect(withMaker(withModel(none, models, models[0], false), models, "A", true)).toEqual(none);
  });
  test("showing one model of a hidden maker shows only that one", () => {
    const off = withMaker(none, models, "A", false);
    expect(ids(withModel(off, models, models[1], true))).toEqual(["a2", "b1"]);
  });
  test("a chat can always start: with nothing left, everything shows", () => {
    expect(ids({ makers: ["A", "B"], models: [] })).toEqual(["a1", "a2", "a3", "b1"]);
  });
});

describe("the saved list", () => {
  const make = (account: HiddenModels) => {
    const server = { saved: account, fail: false };
    const api = {
      hiddenModels: async () => server.saved,
      saveHiddenModels: async (hidden: HiddenModels) => { if (server.fail) throw new Error("offline"); return (server.saved = hidden); },
    };
    let kept: string | null = null;
    return { server, store: createHiddenModelsStore({ api, storage: () => ({ getItem: () => kept, setItem: (_key, value) => { kept = value; } }) }) };
  };
  test("shows at once, is saved in order, and a refused save goes back to what the account has", async () => {
    const { server, store } = make({ makers: ["A"], models: [] });
    await store.getState().load("me");
    expect(store.getState().hidden.makers).toEqual(["A"]);
    const first = store.getState().change({ makers: ["B"], models: [] });
    const second = store.getState().change({ makers: [], models: ["a1"] });
    expect(store.getState()).toMatchObject({ hidden: { models: ["a1"] }, status: "saving" });
    await Promise.all([first, second]);
    expect([server.saved, store.getState().status]).toEqual([{ makers: [], models: ["a1"] }, "saved"]);
    server.fail = true;
    await store.getState().change({ makers: ["B"], models: [] });
    expect(store.getState()).toMatchObject({ hidden: { makers: [], models: ["a1"] }, status: "failed" });
  });
  test("another person on this browser does not get the last one's list", async () => {
    const { server, store } = make({ makers: ["A"], models: [] });
    await store.getState().load("me");
    server.saved = none;
    const loading = store.getState().load("them");
    expect(store.getState().hidden).toEqual(none);
    await loading;
    expect(store.getState().hidden).toEqual(none);
  });
});
