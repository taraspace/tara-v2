import { expect, test } from "bun:test";

import { designChanges, knownOf, newShape, parseDesign, type Photo } from "../lib/images/design";
import { photoBox, placedIn, readAsk, targetOf } from "../lib/images/target";
import { TOOLS } from "../lib/images/client";
import { createPanelStore } from "../stores/panel-store";

const photo = (id: string): Photo => ({ id, picture: `abc/${id}.png`, fit: "cover", box: [0, 0, 1, 1], own: true, turned: false });
const shape = (id: string) => newShape("art", { id, photo: photo(id) });
const base = { picId: null, selId: null, pics: [], shapes: [], plain: false };
const pic = (id: string) => ({ id, visible: true });

test("an AI tool changes the chosen picture and nothing else", () => {
  const all = { ...base, pics: [pic("p1"), pic("p2")], shapes: [shape("me"), newShape("rect", { id: "bar" })] };
  expect(targetOf({ ...all, tool: "background", picId: "p2" })).toEqual({ kind: "pic", id: "p2" });
  expect(targetOf({ ...all, tool: "background", selId: "me", plain: true })).toEqual({ kind: "photo", id: "me" });
  // Nothing chosen: the photo underneath, never the layers painted into it.
  expect(targetOf({ ...all, tool: "background" })).toEqual({ kind: "base" });
  expect(targetOf({ ...all, tool: "background", everything: true })).toEqual({ kind: "flat" });
});

test("on a design's plain background the one picture is meant, and several are asked about", () => {
  expect(targetOf({ ...base, plain: true, shapes: [shape("me"), newShape("rect")] })).toEqual({ kind: "photo", id: "me" });
  expect(targetOf({ ...base, plain: true, shapes: [shape("me")], pics: [pic("p")] })).toEqual({ kind: "choose", count: 2 });
  expect(targetOf({ ...base, plain: true, pics: [{ ...pic("t"), text: {} }] })).toEqual({ kind: "flat" });
  expect(targetOf(base)).toEqual({ kind: "base" });
});

test("a mask finds the whole picture behind the part that shows", () => {
  const box = { x: 100, y: 0, width: 100, height: 100 };
  expect(placedIn(box, { width: 400, height: 200 }, "cover")).toEqual({ x: 50, y: 0, width: 200, height: 100 });
  expect(placedIn(box, { width: 400, height: 200 }, "contain")).toEqual({ x: 100, y: 25, width: 100, height: 50 });
  expect(photoBox(newShape("art", { x: 10, y: 10, width: 200, height: 100, photo: { ...photo("a"), box: [0.5, 0, 0.5, 1] } }))).toEqual({ x: 110, y: 10, width: 100, height: 100 });
});

test("a photo in a design, also one cut to a frame, is found and swapped in place", () => {
  const image = { id: "me", kind: "image", picture: "abc/me.png", x: 10, y: 0, width: 50, height: 100, fit: "cover" };
  const source = JSON.stringify({ revision: 1, pages: [{ canvas: { width: 100, height: 100 }, layers: [{ nodes: [
    { id: "frame", kind: "group", clip: true, children: [{ id: "mask", kind: "ellipse" }, image] },
    { id: "two", kind: "group", children: [{ ...image, id: "a" }, { ...image, id: "b" }] },
  ] }] }] });
  const part = (id: string) => ({ id, key: id, x: 0, y: 0, width: 100, height: 100, box: [0, 0, 100, 100] as [number, number, number, number] });
  const { shapes } = parseDesign("d", source, [part("frame"), part("two")]);
  expect(shapes[0]!.photo).toMatchObject({ id: "me", picture: "abc/me.png", own: false, box: [0.1, 0, 0.5, 1] });
  expect(shapes[1]!.photo).toBeNull();
  const after = [{ ...shapes[0]!, photo: { ...shapes[0]!.photo!, picture: "abc/me-cut.png" } }, shapes[1]!];
  expect(designChanges(knownOf(shapes), after)).toEqual([{ type: "set", id: "me", picture: "abc/me-cut.png" }]);
  // Undo puts the first one back the same way.
  expect(designChanges(knownOf(after), shapes)).toEqual([{ type: "set", id: "me", picture: "abc/me.png" }]);
});

test("Tara's ask reaches the editor, and one it does not know does nothing", () => {
  expect(readAsk('{"tool":"erase","prompt":null,"area":{"x":0,"y":0,"width":0.5,"height":0.5},"left":null}', TOOLS)).toEqual({ tool: "erase", area: { x: 0, y: 0, width: 0.5, height: 0.5 } });
  expect(readAsk('{"tool":"melt"}', TOOLS)).toBeNull();
  expect(readAsk("{", TOOLS)).toBeNull();
  const store = createPanelStore(() => undefined, () => undefined);
  store.getState().reveal({ app: "images", id: 'ai:{"tool":"background"}' }, false);
  expect(store.getState()).toMatchObject({ active: "images", imageAsk: { ai: { tool: "background" } } });
});
