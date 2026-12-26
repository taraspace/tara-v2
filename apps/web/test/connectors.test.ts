import { expect, test } from "bun:test";

import { grouped, inShort, nameFor, splitTools, toolName, type Connector } from "../lib/connectors";

const service = (name: string, group: string): Connector => ({ id: name, name, type: "mcp", description: "", group, examples: [], connected: false, needsSignIn: false, since: null, canSignIn: true });

test("services stand under their headings and are found by name or heading", () => {
  const list = [service("GitHub", "Code"), service("Notion", "Write"), service("Neon", "Code")];
  expect(grouped(list, "").map(([title, items]) => [title, items.length])).toEqual([["Code", 2], ["Write", 1]]);
  expect(grouped(list, " notion ")).toEqual([["Write", [list[1]]]]);
  expect(grouped(list, "code").length).toBe(1);
  expect(grouped(list, "zzz")).toEqual([]);
});

test("tools read as words, and those that change things stand apart", () => {
  expect(toolName({ name: "list_issues", title: null })).toBe("List issues");
  expect(toolName({ name: "getPullRequest", title: null })).toBe("Get pull request");
  expect(toolName({ name: "x", title: "Search pages" })).toBe("Search pages");
  const look = { name: "list_issues", title: null, description: "", readOnly: true };
  const change = { name: "create_issue", title: null, description: "", readOnly: false };
  expect(splitTools([change, look], "")).toEqual({ reads: [look], acts: [change] });
  expect(splitTools([change, look], "create")).toEqual({ reads: [], acts: [change] });
});

test("an own server gets a name from its address", () => {
  expect(nameFor("https://mcp.deepwiki.com/mcp")).toBe("Deepwiki");
  expect(nameFor(" https://tools.example.org ")).toBe("Example");
  expect(nameFor("not an address")).toBe("");
});

test("a long description is cut to its first sentences", () => {
  expect(inShort("Finds pages.\n\nUse a query. " + "Then more words follow here. ".repeat(20)).length).toBeLessThanOrEqual(200);
  expect(inShort("Finds pages, e.g. by name.")).toBe("Finds pages, e.g. by name.");
  expect(inShort("word ".repeat(200))).toEndWith("word…");
  expect(inShort("")).toBe("");
});
