import { describe, expect, test } from "bun:test";

import { parseView } from "@/lib/orbit/apps";
import { buttonLabel, changesSpaces, fileSize, sniff } from "@/lib/spaces/client";
import { createPanelStore, viewOf } from "@/stores/panel-store";

const bytes = (text: string) => Uint8Array.from([...text], (letter) => letter.charCodeAt(0));

describe("Spaces in Orbit", () => {
  test("a session remembers the Space being looked at", () => {
    const store = createPanelStore(() => undefined, () => undefined);
    store.getState().launch("spaces");
    store.getState().setSpace("photo-wall");
    expect(parseView(viewOf(store.getState()))).toEqual({ tabs: ["spaces"], active: "spaces", artifact: null, space: "photo-wall", thread: null, item: null, note: null });
    expect(parseView({ space: 7 }).space).toBeNull();
    expect(parseView({ space: "a".repeat(61) }).space).toBeNull();
  });

  test("a change by Tara adds the tab without taking over, and lists are read again", () => {
    const store = createPanelStore(() => undefined, () => undefined);
    store.getState().launch("notes");
    store.getState().spacesChanged();
    store.getState().spacesChanged();
    expect(store.getState()).toMatchObject({ tabs: ["notes", "spaces"], active: "notes", changed: 2 });
  });

  test("only the tools that change a Space count", () => {
    expect(["create_space", "update_space", "set_space_access", "write_space_page"].every(changesSpaces)).toBe(true);
    expect(["list_spaces", "read_space", "create_artifact"].some(changesSpaces)).toBe(false);
  });

  test("a file's kind is told from its bytes", () => {
    expect(sniff(bytes("\xFF\xD8\xFF\xE0"))).toBe("image/jpeg");
    expect(sniff(bytes("\x89PNG\r\n"))).toBe("image/png");
    expect(sniff(bytes("RIFF0000WEBP"))).toBe("image/webp");
    expect(sniff(bytes("%PDF-1.7"))).toBe("application/pdf");
    expect(sniff(bytes("ID3\x04"))).toBe("audio/mpeg");
    expect(sniff(bytes("\xFF\xFB\x90\x64"))).toBe("audio/mpeg");
    expect(sniff(bytes("RIFF0000WAVE"))).toBe("audio/wav");
    expect(sniff(bytes("0000ftypM4A "))).toBe("audio/mp4");
    expect(sniff(bytes("0000ftypqt  "))).toBe("video/mp4");
    expect(sniff(bytes("\x1A\x45\xDF\xA3"))).toBe("video/webm");
    expect(sniff(bytes("PK\x03\x04"))).toBe("application/octet-stream");
    expect(sniff(bytes("# Menu"))).toBe("text/plain");
    expect(sniff(bytes(""))).toBe("text/plain");
  });

  test("sizes and button labels read plainly", () => {
    expect([fileSize(12), fileSize(2048), fileSize(3 * 1024 * 1024)]).toEqual(["12 B", "2 KB", "3.0 MB"]);
    expect(buttonLabel("Price list.md")).toBe("Price list");
    expect(buttonLabel(`${"x".repeat(80)}.pdf`)).toHaveLength(40);
    expect(buttonLabel(".md")).toBe("Open");
  });
});

describe("what an action shows", () => {
  test("opens the Space, covering the screen only when there is room", () => {
    const narrow = createPanelStore(() => undefined, () => undefined);
    narrow.getState().reveal({ app: "spaces", id: "wall" }, false);
    expect(narrow.getState()).toMatchObject({ tabs: ["spaces"], active: "spaces", space: "wall", open: false });
    narrow.getState().reveal({ app: "spaces", id: "wall", action: "open" }, true);
    expect(narrow.getState().open).toBe(true);
  });

  test("an app this version does not know is ignored", () => {
    const store = createPanelStore(() => undefined, () => undefined);
    store.getState().reveal({ app: "rockets", id: "one" }, true);
    expect(store.getState()).toMatchObject({ tabs: [], active: null, space: null });
  });
});
