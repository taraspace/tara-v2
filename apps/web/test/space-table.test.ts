import { expect, test } from "bun:test";

import { compare, differences, find, isNumeric, isTable, likelyKey, moves, readShown, readTables, sameValue, summarise, writeCsv, type Table } from "@/lib/spaces/table";
import { createPanelStore } from "@/stores/panel-store";

const read = async (name: string, text: string) => (await readTables(name, new TextEncoder().encode(text).buffer as ArrayBuffer))[0]!;
const songs = () => read("songs.csv", "id,title,rank,label\n1,Cuenta,43,Pop\n2,\"End, again\",9,Rock\n3,Zero,,Pop\n4,zero two,100,");

test("a file is read whole, and every row has every column", async () => {
  const long = await read("a.csv", `n,n,\n${"1,2\n".repeat(3000)}`);
  expect([long.rows.length, long.total, long.columns]).toEqual([3000, 3000, ["n", "n (2)", "Column 3"]]);
  expect(long.rows[0]).toEqual(["1", "2", ""]);
  expect((await read("a.jsonl", '{"a":1,"b":{"c":2}}\n{"b":null,"d":true}\n')).rows).toEqual([["1", '{"c":2}', ""], ["", "", "true"]]);
  expect(await readTables("a.json", new TextEncoder().encode('{"a": 1}').buffer as ArrayBuffer)).toEqual([]);
  expect([isTable("A.CSV"), isTable("a.xlsx"), isTable("csv.md")]).toEqual([true, true, false]);
});

test("rows are found by words, by values and in order", async () => {
  const table = await songs();
  expect(find(table, { words: "END again" })).toEqual([1]);
  expect(find(table, { filters: [{ column: 3, is: "same", value: "Pop" }, { column: 3, is: "same", value: "Rock" }] })).toEqual([0, 1, 2]);
  expect(find(table, { filters: [{ column: 3, is: "same", value: "Pop" }, { column: 2, is: "filled", value: "" }] })).toEqual([0]);
  expect(find(table, { filters: [{ column: 2, is: "least", value: "40" }, { column: 2, is: "most", value: "50" }] })).toEqual([0]);
  expect(find(table, { filters: [{ column: 3, is: "empty", value: "" }] })).toEqual([3]);
  // As numbers, and the empty cell last both ways.
  expect([find(table, { sort: { column: 2, down: false } }), find(table, { sort: { column: 2, down: true } })]).toEqual([[1, 0, 3, 2], [3, 0, 1, 2]]);
  expect([isNumeric(table, 2), isNumeric(table, 1)]).toEqual([true, false]);
});

test("a column says what it holds", async () => {
  const table = await songs();
  expect(summarise(table, 3, [0, 1, 2, 3])).toEqual({ filled: 3, empty: 1, distinct: 2, top: [["Pop", 2], ["Rock", 1]], numbers: null });
  expect(summarise(table, 2, [0, 1, 3]).numbers).toEqual({ least: 9, most: 100, mean: 152 / 3, middle: 43, sum: 152 });
});

test("Tara opens a table, or several compared, as she asked", () => {
  const files = [{ id: "f1", name: "a.csv" }, { id: "f2", name: "b.csv" }];
  const id = `table:${JSON.stringify({ space: "sandbox", files, key: "id" })}`;
  const store = createPanelStore(() => undefined, () => undefined);
  store.getState().reveal({ app: "spaces", id, action: "open" }, false);
  expect(store.getState()).toMatchObject({ open: true, active: "spaces", space: "sandbox", spaceFile: { id: "f1", name: "a.csv", beside: [files[1]], look: { key: "id" } } });
  expect(readShown(`table:${JSON.stringify({ space: "s", files: [files[0]], filters: [{ column: "label", is: "same", value: "Pop" }, { column: "x", is: "later" }], sort: { column: "id", down: true } })}`)!.look)
    .toEqual({ filters: [{ column: "label", is: "same", value: "Pop" }], sort: { column: "id", down: true } });
  expect([readShown(id.slice(0, 40)), readShown('table:{"space":"s","files":[]}'), readShown("table:null")]).toEqual([null, null, null]);
});

test("codes are not numbers", () => {
  expect([sameValue("1.0", "1"), sameValue("007", "7"), sameValue(" a", "a"), sameValue("a", "A"), sameValue("", "0")]).toEqual([true, false, true, false, false]);
});

test("files are told apart by their key, whatever the order of rows and columns", async () => {
  const one = await songs();
  const two = await read("again.csv", "label,id,title,rank,problem\nPop,3,Zero,,\nRock,1,Cuenta,43.0,\nRock,2,\"End, again\",9,\nPop,5,New,1,");
  const tables: Table[] = [one, two];
  expect(likelyKey(tables)).toBe("id");
  const found = compare(tables, "id");
  expect([found.same, found.changed, found.missing, found.repeated]).toEqual([2, 1, 2, 0]);
  expect(found.columns.map(({ name, changed }) => [name, changed])).toEqual([["id", 0], ["title", 0], ["rank", 0], ["label", 1], ["problem", 0]]);
  expect(found.rows.find(({ key }) => key === "5")!.at).toEqual([-1, 3]);
  expect(moves(tables, found, 3)).toEqual([{ from: "Pop", to: "Rock", rows: 1 }]);
  expect(differences(tables, found)).toEqual([["row", "difference", "column", "songs.csv", "again.csv"], ["1", "changed", "label", "Pop", "Rock"], ["4", "missing", "", "there", "missing"], ["5", "missing", "", "missing", "there"]]);
});

test("without a key rows are matched by place, and a repeated key in turn", async () => {
  const [a, b, c] = await Promise.all([read("a.csv", "k,v\nx,1\nx,2"), read("b.csv", "k,v\nx,1\nx,3"), read("c.csv", "k,v\nx,1")]);
  expect(likelyKey([a, b])).toBeNull();
  expect(compare([a, b], null)).toMatchObject({ same: 1, changed: 1, missing: 0 });
  // Three files: the last row is missing in one and also differs between the other two.
  expect(compare([a, b, c], "k")).toMatchObject({ same: 1, changed: 0, missing: 1, repeated: 2 });
  expect(compare([a, b, c], "k").rows[1]).toEqual({ key: "x", at: [1, 1, -1], changed: [1] });
});

test("a written table reads back the same", async () => {
  const rows = [["a", "b"], ['say "hi"', "one,\ntwo"], [" kept ", ""]];
  const again = await read("x.csv", writeCsv(rows));
  expect([again.columns, ...again.rows]).toEqual(rows);
});
