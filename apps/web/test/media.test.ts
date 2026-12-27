import { guess, parts, spent, type Export } from "@/lib/media/exports";
import { describe, expect, test } from "bun:test";

import { clock, editedName, peaks } from "../lib/media/edit";
import { begin, change, EMPTY, frameOf, LOOKS, place, redo, reorder, request, rows, split, total, undo, type Project, type Scene, type Sound } from "../lib/media/project";
import { loudness, mixing } from "../lib/media/stage";

const scene = (id: string, part: Partial<Scene> = {}): Scene => ({ id, file: `f-${id}`, name: `${id}.mp4`, kind: "video", length: 10, natural: [640, 360], start: 0, end: 4, speed: 1, volume: 1, turn: 0, look: "none", zoom: false, way: null, ...part });
const sound = (part: Partial<Sound> = {}): Sound => ({ id: "s", file: "song", name: "song.mp3", length: 60, at: 1, start: 5, end: 11, volume: 1, fadeIn: 0, fadeOut: 0, ...part });
const of = (part: Partial<Project>): Project => ({ ...EMPTY, ...part });

describe("the video editor", () => {
  test("scenes follow each other, and a transition makes them overlap by half of the shorter at most", () => {
    const placed = place([scene("a"), scene("b", { way: { kind: "dissolve", seconds: 0.5 } }), scene("c", { end: 1, way: { kind: "slide", seconds: 3 } }), scene("d", { speed: 2 })]);
    expect(placed.map((one) => [one.at, one.lasts, one.over])).toEqual([[0, 4, 0], [3.5, 4, 0.5], [7, 1, 0.5], [8, 2, 0]]);
    expect(total(of({ scenes: [scene("a")], sounds: [sound({ end: 60 })] }))).toBe(4);
    expect(total(of({ sounds: [sound()] }))).toBe(7);
  });

  test("a cut keeps every frame: a scene, a fast scene, a sound and words", () => {
    const fast = split(of({ scenes: [scene("a"), scene("b", { speed: 2, way: { kind: "black", seconds: 0.5 } })] }), 4.5)!;
    expect(fast.project.scenes.map((one) => [one.start, one.end, one.way?.kind])).toEqual([[0, 4, undefined], [0, 2, "black"], [2, 4, undefined]]);
    const cut = split(of({ scenes: [scene("a")], sounds: [sound({ fadeIn: 1, fadeOut: 2 })] }), 3, "s")!;
    expect(cut.project.sounds.map((one) => [one.at, one.start, one.end, one.fadeIn, one.fadeOut])).toEqual([[1, 5, 7, 1, 0], [3, 7, 11, 0, 2]]);
    expect(cut.project.scenes).toHaveLength(1);
    const words = of({ scenes: [scene("a")], layers: [{ id: "w", kind: "words", text: "Hi", colour: "#ffffff", boxed: false, x: 0.5, y: 0.5, size: 0.1, from: 0, to: 4 }] });
    expect(split(words, 1, "w")!.project.layers.map((one) => [one.from, one.to])).toEqual([[0, 1], [1, 4]]);
    expect(split(of({ scenes: [scene("a")] }), 0.02)).toBeNull();
    expect(split(EMPTY, 1)).toBeNull();
  });

  test("a scene moves, and what overlaps gets its own row", () => {
    expect(reorder(of({ scenes: ["a", "b", "c"].map((id) => scene(id)) }), "a", 2).scenes.map((one) => one.id)).toEqual(["b", "c", "a"]);
    expect([...rows([{ id: "a", from: 0, to: 4 }, { id: "b", from: 2, to: 5 }, { id: "c", from: 4, to: 6 }])]).toEqual([["a", 0], ["b", 1], ["c", 0]]);
  });

  test("one drag is undone at once, and redone", () => {
    let history = begin(EMPTY);
    for (const fadeIn of [1, 2, 3]) history = change(history, (now) => ({ ...now, fadeIn }), "drag");
    history = change(history, (now) => ({ ...now, fadeOut: 1 }));
    expect(undo(history).now.fadeIn).toBe(3);
    expect(undo(undo(history)).now).toBe(EMPTY);
    expect(redo(undo(history)).now.fadeOut).toBe(1);
  });

  test("asks the core for scenes, looks, transitions, layers and sounds", () => {
    const project = of({
      size: "short", fadeOut: 1,
      scenes: [scene("a", { start: 1, look: "warm" }), scene("b", { kind: "picture", zoom: true, way: { kind: "circle", seconds: 0.5 } })],
      layers: [{ id: "w", kind: "words", text: "Hi", colour: "#ffffff", boxed: false, x: 0.5, y: 0.5, size: 0.1, from: 1, to: 99 }],
      sounds: [sound({ end: 60, fadeOut: 2 })],
    });
    const drawn = new Map([["w", { image: "aGk=", x: 0.4, y: 0.45, width: 0.2 }]]);
    expect(request(project, "mp4", 0, drawn)).toEqual({
      output: "mp4",
      clips: [{ file: "f-a", start: 1, end: 4, look: "warm" }, { file: "f-b", seconds: 4, zoom: true, transition: { kind: "circle", seconds: 0.5 } }],
      steps: [{ op: "frame", width: 1080, height: 1920, fit: "blur" }, { op: "fade", direction: "out", start: 5.5, duration: 1 }],
      layers: [{ image: "aGk=", x: 0.4, y: 0.45, width: 0.2, start: 1, end: 6.5 }],
      sounds: [{ file: "song", at: 1, start: 5, end: 10.5, fadeOut: 2 }],
    });
    expect(request(project, "jpg", 2, drawn)).toEqual({ output: "jpg", clips: [{ file: "f-a", start: 3, end: 3.5, look: "warm" }], steps: [{ op: "frame", width: 1080, height: 1920, fit: "blur" }], layers: [{ image: "aGk=", x: 0.4, y: 0.45, width: 0.2 }] });
    expect(request(of({ sounds: [sound()] }), "mp3", 0, new Map())).toEqual({ output: "mp3", steps: [], sounds: [{ file: "song", at: 1, start: 5, end: 11 }] });
  });

  test("the size: the first scene's own, turned and never over 1920, or a chosen shape", () => {
    expect(frameOf(of({ scenes: [scene("a", { natural: [3840, 2160], turn: 90 })] }))).toEqual([1080, 1920]);
    expect(frameOf(of({ scenes: [scene("a", { natural: [641, 361] })] }))).toEqual([642, 362]);
    expect(frameOf(of({ size: "square" }))).toEqual([1080, 1080]);
  });

  test("the preview mixes as the result does", () => {
    expect(mixing("black", 0).before.opacity).toBe("1");
    expect(mixing("black", 1).after.opacity).toBe("1");
    expect(mixing("white", 0.5).behind).toBe("white");
    expect(mixing("wipe", 0.25).after.clipPath).toBe("inset(0 0 0 75%)");
    expect(mixing("circle", 0.5).after.maskImage).toContain("rgb(0 0 0 / 1) 0%, ");
    expect(mixing("circle", 0.5).after.maskImage).toContain("rgb(0 0 0 / 0) 100%");
    expect([0.5, 1.5, 3, 6.5, 8].map((at) => loudness(sound({ fadeIn: 1, fadeOut: 1 }), at, 60))).toEqual([0, 0.5, 1, 0.5, 0]);
    expect(loudness(sound({ fadeOut: 1 }), 3.5, 4)).toBe(0.5);
  });

  test("the looks are the core's own numbers", async () => {
    const core = await Bun.file(new URL("../../../crates/video/src/lib.rs", import.meta.url)).text();
    for (const [name, matrix] of Object.entries(LOOKS)) {
      const said = core.match(new RegExp(`Look::${name[0].toUpperCase()}${name.slice(1)} => "colorchannelmixer=([^"]+)"`))![1].split(":").map(Number);
      expect(said.filter((_, at) => at % 4 !== 3)).toEqual([...matrix]);
    }
  });

  test("times, names and the wave", () => {
    expect([clock(0), clock(75), clock(3725), clock(9.96, true), clock(NaN)]).toEqual(["0:00", "1:15", "1:02:05", "0:09.9", "0:00"]);
    expect(editedName("My song.final.mp3", "mp3")).toBe("My song.final (edited).mp3");
    expect(editedName("Clip (edited).mp4", "gif")).toBe("Clip (edited).gif");
    expect(peaks(new Float32Array([0, 0.5, -1, 0.25]), 2)).toEqual([0.5, 1]);
  });

  test("an export says how long it took, where, and how long the next should", () => {
    const one = (total: number, length: number, part: Partial<Export> = {}): Export => ({ name: "a.mp4", output: "mp4", at: 1, length, total, ...part });
    expect([14_832, 59_940, 59_960, 95_000, 119_800].map(spent)).toEqual(["14.8 s", "59.9 s", "1 min 0 s", "1 min 35 s", "2 min 0 s"]);
    expect(guess([], "mp4", 10)).toBeNull();
    // Twice as long takes twice the time; a failed one and other kinds say nothing about it.
    expect(guess([one(10_000, 10), one(100, 10, { problem: "no" }), one(1, 10, { output: "gif" })], "mp4", 20)).toBe(20_000);
    expect(guess([one(2_000, 0, { output: "jpg" })], "jpg", 0)).toBe(2_000);
    expect(parts(one(10_000, 10, { took: { read: 1000, wait: 0, make: 8000, save: 500 } }))).toEqual([["Opening files", 1000], ["Making", 8000], ["Saving", 500], ["Sending", 500]]);
    expect(parts(one(10_000, 10))).toEqual([]);
  });
});
