import { describe, expect, test } from "bun:test";

import { changesNotes, titleFrom } from "@/lib/notes/client";
import { createPanelStore } from "@/stores/panel-store";

const fresh = () => createPanelStore(() => undefined, () => undefined);

describe("Notes", () => {
  test("a title comes from the first line", () => {
    expect(titleFrom("\n## Bagan\thotels\nmore")).toBe("Bagan hotels");
    expect(titleFrom("   ")).toBe("Untitled note");
    expect(Array.from(titleFrom("é".repeat(200)))).toHaveLength(120);
    expect([changesNotes("write_note"), changesNotes("read_note")]).toEqual([true, false]);
  });

  test("a report Tara saved is opened; an archived one leaves the list", () => {
    const store = fresh();
    store.getState().reveal({ app: "notes", id: "n1" }, true);
    expect(store.getState()).toMatchObject({ active: "notes", note: "n1", open: true });
    store.getState().reveal({ app: "notes", id: "" }, true);
    expect(store.getState().note).toBe("n1");
  });

  test("a note Tara writes never moves someone who is reading another, or in another app", () => {
    const store = fresh();
    store.getState().reveal({ app: "notes", id: "n1" }, true);
    store.getState().reveal({ app: "notes", id: "n2" }, true);
    expect(store.getState()).toMatchObject({ active: "notes", note: "n1" });
    store.getState().launch("calendar");
    store.getState().reveal({ app: "notes", id: "n3" }, true);
    expect(store.getState()).toMatchObject({ active: "calendar", note: "n1" });
    expect(store.getState().tabs).toContain("notes");
    // Asked to open it, the person gets it.
    store.getState().reveal({ app: "notes", id: "n3", action: "open" }, true);
    expect(store.getState()).toMatchObject({ active: "notes", note: "n3" });
  });
});

describe("Tara opening and closing apps", () => {
  test("on a phone, asking to open covers the chat and closing brings it back; her own changes do neither", () => {
    const store = fresh();
    store.getState().reveal({ app: "notes", id: "n1" }, false);
    expect(store.getState()).toMatchObject({ active: "notes", open: false });
    store.getState().reveal({ app: "calendar", id: "", action: "open" }, false);
    expect(store.getState()).toMatchObject({ active: "calendar", open: true });
    store.getState().reveal({ app: "notes", id: "", action: "close" }, false);
    expect(store.getState().open).toBe(true);
    store.getState().reveal({ app: "calendar", id: "", action: "close" }, false);
    expect(store.getState().open).toBe(false);
  });

  test("opening switches and keeps what was selected; closing closes the tab", () => {
    const store = fresh();
    store.getState().reveal({ app: "reviews", id: "food-sakura", action: "open" }, true);
    store.getState().reveal({ app: "calendar", id: "", action: "open" }, true);
    store.getState().reveal({ app: "reviews", id: "", action: "open" }, true);
    expect(store.getState()).toMatchObject({ tabs: ["reviews", "calendar"], active: "reviews", item: "food-sakura" });
    store.getState().reveal({ app: "settings", id: "", action: "open" }, false);
    expect(store.getState()).toMatchObject({ active: "settings" });
    store.getState().reveal({ app: "settings", id: "", action: "close" }, true);
    store.getState().reveal({ app: "later-app", id: "", action: "open" }, true);
    expect(store.getState()).toMatchObject({ tabs: ["reviews", "calendar"], active: "calendar" });
  });
});
