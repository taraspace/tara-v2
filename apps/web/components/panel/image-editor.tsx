"use client";

import { confirmAction } from "@/components/confirm-host";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import {
  ArrowDown, ArrowUp, BoxSelect, Brush, Check, Circle, Crop, Download, Eraser, Expand, FlipHorizontal2, FlipVertical2, FolderOpen, Hand, ImagePlus, Maximize2, Minimize2, Minus, MousePointer2, Plus,
  PenTool, Redo2, RotateCcw, RotateCw, Save, SlidersHorizontal, Sparkles, Square, Trash2, Type, Undo2,
} from "lucide-react";

import { AppBar } from "@/components/panel/app-bar";
import { usePanelStore } from "@/stores/panel-store";
import { Button } from "@tara/ui/ui/button";
import { Input } from "@tara/ui/ui/input";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { Textarea } from "@tara/ui/ui/textarea";
import { errorText } from "@/lib/api";
import { dataBlob, toPicture as chatPicture, type Picture } from "@/lib/pictures";
import {
  base64Of, blobOf, canvasFromBlob, boxOfRatio, canvasFromBase64, canvasOf, changed, clampZoom, cleared, context, cropped, dragHandle, extended, filled, filterOf,
  filters, fitView, flipped, fontOf, HANDLES, handleAt, History, inside, kept as keptBox, LARGEST, letterBox, lettered, NEUTRAL, normalised, RATIOS,
  rotated, scaled, scaleFor, sharpened, sidesFor, Stroke, toPicture, zoomAt, adjusted, FONTS,
  type Adjust, type Box, type Handle, type Lettering, type Pt, type View,
} from "@/lib/images/editor";
import { imagesClient, type EditInput, type Kept, type Tool } from "@/lib/images/client";
import { useUnsavedWarning } from "@/lib/use-unsaved-warning";
import { boundsOf, designClient, watchDesign, hit, MAX_SHAPES, NAME, newShape, paint, shiftPath, textBox, type DesignFile, type Kind, type Shape } from "@/lib/images/design";

type Mode = "hand" | "brush" | "eraser" | "select" | "crop" | "text" | "shapes" | "extend" | "shrink" | "adjust" | "ai";
type ShapeTool = "pick" | Kind;
type Spec = { id: Tool; label: string; hint: string; prompt?: "needed" | "optional"; find?: string; mask?: boolean };

/** What each AI tool needs from the person. The rules are checked again in the core. */
const AI: Spec[] = [
  { id: "prompt", label: "Change", hint: "Say what to change, and the rest stays.", prompt: "needed" },
  { id: "inpaint", label: "Paint and change", hint: "Paint over the area (or select it), then say what goes there.", prompt: "needed", mask: true },
  { id: "erase", label: "Erase", hint: "Paint over what to remove, or select it.", mask: true },
  { id: "replace", label: "Replace", hint: "Name a thing and say what replaces it.", prompt: "needed", find: "What to replace" },
  { id: "recolor", label: "Recolor", hint: "Name a thing and say its new colour.", prompt: "needed", find: "What to recolor" },
  { id: "sketch", label: "From sketch", hint: "Turn a drawing into a finished picture.", prompt: "needed" },
  { id: "background", label: "Remove background", hint: "Cut the subject out." },
  { id: "upscale", label: "Upscale", hint: "A larger, sharper copy." },
];

const TOOL_LIST: { id: Mode; label: string; icon: typeof Hand; key: string }[] = [
  { id: "hand", label: "Move view", icon: Hand, key: "H" },
  { id: "brush", label: "Brush", icon: Brush, key: "B" },
  { id: "eraser", label: "Eraser", icon: Eraser, key: "E" },
  { id: "select", label: "Select", icon: BoxSelect, key: "M" },
  { id: "crop", label: "Crop", icon: Crop, key: "C" },
  { id: "text", label: "Text", icon: Type, key: "T" },
  { id: "shapes", label: "Pentool", icon: PenTool, key: "V" },
  { id: "extend", label: "Extend", icon: Expand, key: "X" },
  { id: "shrink", label: "Shrink", icon: Minimize2, key: "R" },
  { id: "adjust", label: "Adjust", icon: SlidersHorizontal, key: "A" },
  { id: "ai", label: "AI tools", icon: Sparkles, key: "I" },
];

const BRUSH_MODES: Mode[] = ["brush", "eraser"];
const ACCENT = "#0a84ff";

/** A generated picture laid above the photo: an editor layer only (a .pen cannot hold a photo). */
type Pic = { id: string; canvas: HTMLCanvasElement; x: number; y: number; width: number; height: number; visible: boolean; label: string };

type Drag =
  | { kind: "pic-move"; id: string; last: Pt }
  | { kind: "stroke" }
  | { kind: "ink"; id: string }
  | { kind: "mask"; last: Pt }
  | { kind: "select"; from: Pt }
  | { kind: "handle"; handle: Handle; of: "crop" | "extend" }
  | { kind: "move"; offset: Pt; of: "crop" | "text" }
  | { kind: "shape-move"; id: string; last: Pt }
  | { kind: "pen-handle"; id: string; index: number; from: Pt }
  | { kind: "shape-size"; id: string; handle: Handle }
  | { kind: "shape-make"; id: string; from: Pt }
  | { kind: "line-end"; id: string; end: 0 | 1; fixed: Pt }
  | { kind: "pan"; from: Pt; view: View };

/** A grey and white check for showing what is empty. Made once. */
let checker: CanvasPattern | null = null;
function checkerboard(draw: CanvasRenderingContext2D) {
  if (checker) return checker;
  const tile = canvasOf(16, 16);
  const t = context(tile);
  t.fillStyle = "#d9d9de";
  t.fillRect(0, 0, 16, 16);
  t.fillStyle = "#f4f4f6";
  t.fillRect(0, 0, 8, 8);
  t.fillRect(8, 8, 8, 8);
  checker = draw.createPattern(tile, "repeat");
  return checker;
}

const round = (box: Box): Box => ({ x: Math.round(box.x), y: Math.round(box.y), width: Math.round(box.width), height: Math.round(box.height) });

/**
 * The picture editor. Everything but the AI tools runs in this browser tab on a canvas (brush, eraser, selection, crop,
 * text, extend, colour, turn and flip, undo), so it costs the server nothing and answers at once. A change reaches the
 * core only when an AI tool is pressed (credit) or the picture is saved. Pieces are from pentool Studio's photo editor
 * (see `lib/images/editor.ts`). Nothing is saved to Spaces until Save.
 */
export function ImageEditor({ bar, start, request, opening, placing, onOpen, onExit }: {
  bar: HTMLElement | null;
  start: HTMLCanvasElement;
  /** Tara (or a link) opened an AI tool with words filled in. */
  request: { tool: Tool; text: string; n: number } | null;
  /** Tara drew in this design: open it and keep it live. */
  opening?: { name: string; n: number } | null;
  /** Tara asked for a generated picture in a box on the design. */
  placing?: { prompt: string; x: number; y: number; width: number; height: number; n: number } | null;
  onOpen: () => void;
  onExit: () => void;
}) {
  const [doc, setDoc] = useState(start);
  const [mode, setMode] = useState<Mode>("brush");
  const [view, setView] = useState<View>({ zoom: 1, x: 0, y: 0 });
  const [brush, setBrush] = useState({ size: Math.max(6, Math.round(Math.max(start.width, start.height) / 60)), softness: 0.3, opacity: 1, color: "#e5484d" });
  const [selection, setSelection] = useState<Box | null>(null);
  const [crop, setCrop] = useState<Box | null>(null);
  const [ratio, setRatio] = useState<number | null>(null);
  const [ext, setExt] = useState<Box | null>(null);
  const [lettering, setLettering] = useState<Lettering>({ text: "Text", size: Math.max(24, Math.round(start.width / 18)), color: "#ffffff", bold: true, italic: false, font: FONTS[0] });
  const [textAt, setTextAt] = useState<Pt | null>(null);
  const [adjust, setAdjust] = useState<Adjust>(NEUTRAL);
  const [sharp, setSharp] = useState(0);
  const [ai, setAi] = useState<Tool>("prompt");
  const [prompt, setPrompt] = useState("");
  const [find, setFind] = useState("");
  const [painted, setPainted] = useState(false);
  const [fill, setFill] = useState("#ffffff");
  const [busy, setBusy] = useState<"ai" | "keep" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [savedAs, setSavedAs] = useState<{ kept: Kept; shapes: Shape[]; pics: Pic[] } | null>(null);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const [edits, setEdits] = useState(0);
  const [shapes, setShapes] = useState<Shape[]>([]);
  const [pics, setPics] = useState<Pic[]>([]);
  // "Saved" holds only while the layers are the ones that were saved; a change to the picture itself clears it in `commit` and `travel`.
  const saved = savedAs && savedAs.shapes === shapes && savedAs.pics === pics ? savedAs.kept : null;
  useUnsavedWarning(edits > 0 && !saved);
  const sentLayers = useRef<{ shapes: Shape[]; pics: Pic[] } | null>(null);
  const [selId, setSelId] = useState<string | null>(null);
  const [picId, setPicId] = useState<string | null>(null);
  const [shapeTool, setShapeTool] = useState<ShapeTool>("path");
  const [penId, setPenId] = useState<string | null>(null);
  /** The saved design being kept in step with the server (Tara's drawing shows here, this editor's writes go there). */
  const say = usePanelStore((state) => state.say);
  const attach = usePanelStore((state) => state.attach);
  const [liveName, setLiveName] = useState<string | null>(null);
  const [asking, setAsking] = useState("");
  const dirty = useRef(false);
  const pulls = useRef(0);
  const stale = useRef(false);
  const fromServer = useRef(false);
  const [ink, setInk] = useState({ fill: "#e5484d", stroke: "#111111", strokeWidth: 4, fontSize: Math.max(24, Math.round(start.width / 20)) });
  const [designName, setDesignName] = useState("");
  const [designs, setDesigns] = useState<DesignFile[] | null>(null);
  const [designNote, setDesignNote] = useState<string | null>(null);
  const [designBusy, setDesignBusy] = useState(false);

  const area = useRef<HTMLCanvasElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLElement>(null);
  const history = useRef(new History());
  const stroke = useRef<Stroke | null>(null);
  const drag = useRef<Drag | null>(null);
  const hover = useRef<Pt | null>(null);
  const pointers = useRef(new Map<number, Pt>());
  const pinch = useRef<{ distance: number; centre: Pt; view: View } | null>(null);
  const space = useRef(false);
  const moved = useRef(false);
  const refit = useRef(true);
  const preview = useRef<HTMLCanvasElement | null>(null);
  const mask = useRef<HTMLCanvasElement | null>(null);
  const tint = useRef<HTMLCanvasElement | null>(null);
  const frame = useRef(0);
  /** Shape ids the design file on the server holds, so a shape taken away since is hidden there on Save. */
  const onServer = useRef(new Set<string>());
  const once = useRef(crypto.randomUUID());
  const spec = AI.find((item) => item.id === ai)!;

  /** What the pointer handlers and the drawing read; refreshed after every render so they never see stale state. */
  const live = useRef({ doc, mode, view, brush, selection, crop, ratio, ext, lettering, textAt, adjust, ai: spec, painted, shapes, pics, selId, picId, shapeTool, ink, penId, inked: false });
  const draw = useRef<() => void>(() => undefined);
  const schedule = () => {
    if (frame.current) return;
    frame.current = requestAnimationFrame(() => { frame.current = 0; draw.current(); });
  };
  useLayoutEffect(() => {
    live.current = { doc, mode, view, brush, selection, crop, ratio, ext, lettering, textAt, adjust, ai: spec, painted, shapes, pics, selId, picId, shapeTool, ink, penId, inked: !!liveName };
    schedule();
  });

  const area2 = () => { const el = area.current; return el ? { width: el.clientWidth, height: el.clientHeight } : { width: 1, height: 1 }; };
  const fit = useCallback((picture: HTMLCanvasElement) => setView(fitView(picture, area2())), []);

  // The first history step is the picture as it was opened.
  useEffect(() => {
    const entries = history.current;
    if (entries.length === 0) void entries.push(start);
    return () => { cancelAnimationFrame(frame.current); frame.current = 0; };
  }, [start]);

  // Size the drawing to its box (sharp on dense screens) and keep the picture fitted until the person moves it.
  useEffect(() => {
    const el = area.current;
    if (!el) return;
    const resize = () => {
      const dpr = window.devicePixelRatio || 1;
      el.width = Math.max(1, Math.round(el.clientWidth * dpr));
      el.height = Math.max(1, Math.round(el.clientHeight * dpr));
      if (!moved.current || refit.current) { refit.current = false; fit(live.current.doc); }
      schedule();
    };
    resize();
    const watch = new ResizeObserver(resize);
    watch.observe(el);
    return () => watch.disconnect();
  }, [fit]);

  // A new picture size needs fresh mask layers and a fresh fit.
  useEffect(() => {
    mask.current = canvasOf(doc.width, doc.height);
    tint.current = canvasOf(doc.width, doc.height);
    const m = context(mask.current);
    m.fillStyle = "#000";
    m.fillRect(0, 0, doc.width, doc.height);
    preview.current = null;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPainted(false);
    if (refit.current) { refit.current = false; fit(doc); }
  }, [doc, fit]);

  // Wheel zooms around the pointer; it must be a non-passive listener to keep the page still.
  useEffect(() => {
    const el = area.current;
    if (!el) return;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const box = el.getBoundingClientRect();
      const at = { x: event.clientX - box.left, y: event.clientY - box.top };
      moved.current = true;
      if (event.ctrlKey || event.metaKey || Math.abs(event.deltaY) >= Math.abs(event.deltaX)) {
        setView((v) => zoomAt(v, at, v.zoom * Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.0016))));
      } else setView((v) => ({ ...v, x: v.x - event.deltaX, y: v.y - event.deltaY }));
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, []);

  // Entering a tool prepares its box.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (mode === "crop" && !crop) setCrop({ x: 0, y: 0, width: doc.width, height: doc.height });
    if (mode === "extend" && !ext) setExt({ x: 0, y: 0, width: doc.width, height: doc.height });
    if (mode !== "crop" && crop) setCrop(null);
    if (mode !== "extend" && ext) setExt(null);
    if (mode !== "text" && textAt) setTextAt(null);
    if (mode !== "adjust" && changed(adjust)) setAdjust(NEUTRAL);
    if (mode !== "adjust" && sharp) setSharp(0);
  }, [mode, doc, crop, ext, textAt, adjust, sharp]);

  useEffect(() => {
    if (!request) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setMode("ai");
    setAi(request.tool);
    if (AI.find((item) => item.id === request.tool)?.find) setFind(request.text);
    else setPrompt(request.text);
  }, [request]);

  // ------------------------------------------------------------------------------------------ drawing

  const drawNow = () => {
    const el = area.current;
    if (!el) return;
    const L = live.current;
    const ctx = el.getContext("2d");
    if (!ctx) return;
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, el.width, el.height);
    ctx.scale(dpr, dpr);
    const { zoom, x, y } = L.view;
    const space: Box = L.mode === "extend" && L.ext ? L.ext : { x: 0, y: 0, width: L.doc.width, height: L.doc.height };

    // What is empty shows as a check; a soft shadow lifts the picture off the window.
    ctx.save();
    ctx.shadowColor = "rgba(0,0,0,.35)";
    ctx.shadowBlur = 18;
    ctx.fillStyle = "#ccc";
    ctx.fillRect(x + space.x * zoom, y + space.y * zoom, space.width * zoom, space.height * zoom);
    ctx.restore();
    const pattern = checkerboard(ctx);
    if (pattern) {
      ctx.fillStyle = pattern;
      ctx.fillRect(x + space.x * zoom, y + space.y * zoom, space.width * zoom, space.height * zoom);
    }

    ctx.save();
    ctx.translate(x, y);
    ctx.scale(zoom, zoom);
    ctx.imageSmoothingEnabled = zoom < 3;
    ctx.imageSmoothingQuality = "high";
    let source = L.doc;
    if (stroke.current) {
      const p = (preview.current ??= canvasOf(L.doc.width, L.doc.height));
      const pc = context(p);
      pc.clearRect(0, 0, p.width, p.height);
      pc.drawImage(L.doc, 0, 0);
      stroke.current.paintOnto(pc);
      source = p;
    }
    const tuning = L.mode === "adjust" && changed(L.adjust) && filters();
    if (tuning && !L.picId && !L.selection) ctx.filter = filterOf(L.adjust);
    ctx.drawImage(source, 0, 0);
    ctx.filter = "none";
    if (tuning && !L.picId && L.selection) {
      // Only the selected part shows the change, as in Photoshop.
      ctx.save();
      ctx.beginPath();
      ctx.rect(L.selection.x, L.selection.y, L.selection.width, L.selection.height);
      ctx.clip();
      ctx.filter = filterOf(L.adjust);
      ctx.drawImage(source, 0, 0);
      ctx.restore();
      ctx.filter = "none";
    }
    // Shapes are cut at the picture's edge: what lies outside the frame is not part of the picture and is not drawn.
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, L.doc.width, L.doc.height);
    ctx.clip();
    for (const pic of L.pics) {
      if (!pic.visible) continue;
      if (tuning && L.picId === pic.id) ctx.filter = filterOf(L.adjust);
      ctx.drawImage(pic.canvas, pic.x, pic.y, pic.width, pic.height);
      ctx.filter = "none";
    }
    for (const shape of L.shapes) paint(ctx, shape);
    ctx.restore();

    if (L.mode === "ai" && L.ai.mask && tint.current) ctx.drawImage(tint.current, 0, 0);
    const px = 1 / zoom;
    const outline = (b: Box, dash = true) => {
      ctx.lineWidth = px * 1.5;
      ctx.setLineDash([]);
      ctx.strokeStyle = "rgba(0,0,0,.7)";
      ctx.strokeRect(b.x, b.y, b.width, b.height);
      ctx.strokeStyle = "#fff";
      if (dash) ctx.setLineDash([6 * px, 5 * px]);
      ctx.strokeRect(b.x, b.y, b.width, b.height);
      ctx.setLineDash([]);
    };
    const chosenPic = L.mode === "shapes" ? L.pics.find((pic) => pic.id === L.picId && pic.visible) : undefined;
    if (chosenPic) outline(chosenPic);
    const handles = (b: Box) => {
      for (const h of HANDLES) {
        const p = handleAt(b, h);
        ctx.fillStyle = "#fff";
        ctx.strokeStyle = ACCENT;
        ctx.lineWidth = px * 1.5;
        ctx.fillRect(p.x - 5 * px, p.y - 5 * px, 10 * px, 10 * px);
        ctx.strokeRect(p.x - 5 * px, p.y - 5 * px, 10 * px, 10 * px);
      }
    };
    if (L.selection) outline(L.selection);
    const chosen = L.mode === "shapes" ? L.shapes.find((item) => item.id === L.selId) : undefined;
    if (chosen) {
      if (chosen.kind === "line") {
        for (const [px0, py0] of [[chosen.x, chosen.y], [chosen.x + chosen.width, chosen.y + chosen.height]] as const) {
          ctx.fillStyle = "#fff"; ctx.strokeStyle = ACCENT; ctx.lineWidth = px * 1.5;
          ctx.fillRect(px0 - 5 * px, py0 - 5 * px, 10 * px, 10 * px);
          ctx.strokeRect(px0 - 5 * px, py0 - 5 * px, 10 * px, 10 * px);
        }
      } else if (chosen.kind === "text") outline(textBox(ctx, chosen), false);
      else if (chosen.kind === "path" && chosen.path) {
        outline(boundsOf(chosen), false);
        for (const q of chosen.path.nodes) { ctx.fillStyle = "#fff"; ctx.strokeStyle = ACCENT; ctx.lineWidth = px * 1.5; ctx.beginPath(); ctx.arc(q.x, q.y, 4 * px, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); }
      } else { const box = boundsOf(chosen); outline(box, false); handles(box); }
    }
    if (L.mode === "crop" && L.crop) {
      const c = L.crop;
      ctx.fillStyle = "rgba(0,0,0,.55)";
      ctx.beginPath();
      ctx.rect(0, 0, L.doc.width, L.doc.height);
      ctx.rect(c.x, c.y, c.width, c.height);
      ctx.fill("evenodd");
      ctx.strokeStyle = "rgba(255,255,255,.55)";
      ctx.lineWidth = px;
      for (const i of [1, 2]) {
        ctx.beginPath();
        ctx.moveTo(c.x + (c.width * i) / 3, c.y);
        ctx.lineTo(c.x + (c.width * i) / 3, c.y + c.height);
        ctx.moveTo(c.x, c.y + (c.height * i) / 3);
        ctx.lineTo(c.x + c.width, c.y + (c.height * i) / 3);
        ctx.stroke();
      }
      outline(c, false);
      handles(c);
    }
    if (L.mode === "extend" && L.ext) {
      ctx.fillStyle = "rgba(10,132,255,.14)";
      ctx.beginPath();
      ctx.rect(L.ext.x, L.ext.y, L.ext.width, L.ext.height);
      ctx.rect(0, 0, L.doc.width, L.doc.height);
      ctx.fill("evenodd");
      outline(L.ext);
      handles(L.ext);
    }
    if (L.mode === "text" && L.textAt) {
      lettered(ctx, L.lettering, L.textAt);
      outline(letterBox(ctx, L.lettering, L.textAt));
    }
    ctx.restore();

    const here = hover.current;
    const ring = BRUSH_MODES.includes(L.mode) || (L.mode === "ai" && L.ai.mask);
    if (ring && here && !drag.current?.kind.startsWith("pan")) {
      ctx.beginPath();
      ctx.arc(here.x, here.y, Math.max(2, (L.brush.size / 2) * zoom), 0, Math.PI * 2);
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = "rgba(0,0,0,.7)";
      ctx.stroke();
      ctx.lineWidth = 0.75;
      ctx.strokeStyle = "#fff";
      ctx.stroke();
    }
  };

  useLayoutEffect(() => { draw.current = drawNow; });

  // ------------------------------------------------------------------------------------------ changes

  /** Make `next` the picture: one undo step. A new size refits the view. */
  const commit = (next: HTMLCanvasElement) => {
    const old = live.current.doc;
    if (next.width !== old.width || next.height !== old.height) refit.current = true;
    moved.current = moved.current && !refit.current;
    setDoc(next);
    setSelection(null);
    setCrop(null);
    setExt(null);
    setTextAt(null);
    setAdjust(NEUTRAL);
    setSharp(0);
    setSavedAs(null);
    setProblem(null);
    once.current = crypto.randomUUID();
    void history.current.push(next).then(() => {
      setCanUndo(history.current.canUndo);
      setCanRedo(history.current.canRedo);
      setEdits(history.current.steps);
    });
  };
  const travel = async (by: -1 | 1) => {
    if (busy) return;
    const back = await history.current.move(by);
    if (!back) return;
    if (back.width !== live.current.doc.width || back.height !== live.current.doc.height) refit.current = true;
    setDoc(back);
    setSelection(null);
    setCrop(null);
    setExt(null);
    setSavedAs(null);
    setCanUndo(history.current.canUndo);
    setCanRedo(history.current.canRedo);
    setEdits(history.current.steps);
  };
  const copy = () => {
    const out = canvasOf(doc.width, doc.height);
    context(out).drawImage(doc, 0, 0);
    return out;
  };

  // ---- shapes: a list drawn above the picture, kept in the same .pen designs Tara draws in

  const merged = () => {
    const out = copy();
    const c = context(out);
    for (const pic of pics) if (pic.visible) c.drawImage(pic.canvas, pic.x, pic.y, pic.width, pic.height);
    for (const shape of shapes) paint(c, shape);
    return out;
  };
  /** Paints the shapes into the picture (one undo step) and returns it. Shapes leave the list. */
  const mergeShapes = () => {
    if (!shapes.length && !pics.length) return doc;
    const out = merged();
    setShapes([]);
    setPics([]);
    setSelId(null);
    commit(out);
    return out;
  };
  /** Pick a tool. Anything that changes the picture's pixels or size first paints the shapes into it. */
  const choose = (next: Mode) => {
    if (penId) finishPen();
    if (next !== "shapes" && next !== "hand" && (shapes.length || pics.length)) mergeShapes();
    setMode(next);
  };
  const finishPen = () => {
    setShapes((list) => list.filter((item) => item.id !== penId || (item.path?.nodes.length ?? 0) >= 2));
    setPenId(null);
    setShapeTool("pick");
  };
  const edit = (patch: Partial<Shape>) => {
    setInk((old) => ({
      fill: patch.fill ?? old.fill, stroke: patch.stroke ?? old.stroke,
      strokeWidth: patch.strokeWidth ?? old.strokeWidth, fontSize: patch.fontSize ?? old.fontSize,
    }));
    if (selId) setShapes((list) => list.map((item) => (item.id === selId ? { ...item, ...patch } : item)));
  };
  const addShape = (shape: Shape) => {
    if (live.current.shapes.length >= MAX_SHAPES) { setProblem(`A design holds at most ${MAX_SHAPES} shapes.`); return false; }
    setShapes((list) => [...list, shape]);
    setSelId(shape.id);
    return true;
  };
  const dropShape = (target: string | null = selId) => {
    if (!target) return;
    setShapes((list) => list.filter((item) => item.id !== target));
    if (target === selId) setSelId(null);
  };
  const reorder = (by: 1 | -1, target: string | null = selId) => {
    setShapes((list) => {
      const at = list.findIndex((item) => item.id === target);
      const to = at + by;
      if (at < 0 || to < 0 || to >= list.length) return list;
      const next = [...list];
      [next[at], next[to]] = [next[to]!, next[at]!];
      return next;
    });
  };
  const openedName = useRef<string | null>(null);
  const loadDesigns = async () => {
    setDesignBusy(true);
    setDesignNote(null);
    try {
      const found = await designClient.list();
      setDesigns(found.designs);
      if (!found.available) setDesignNote("Designs are not switched on here yet.");
    } catch (failure) {
      setDesignNote(errorText(failure));
    } finally {
      setDesignBusy(false);
    }
  };
  const openDesign = async (name: string, ask = true) => {
    if (ask && edits > 0 && !(await confirmAction({ title: "Open this design?", description: "Your picture here is replaced (undo brings it back).", confirm: "Open design" }))) return;
    setDesignBusy(true);
    setDesignNote(null);
    try {
      const opened = await designClient.open(name);
      const page = canvasOf(opened.width, opened.height);
      const c = context(page);
      c.fillStyle = opened.background;
      c.fillRect(0, 0, page.width, page.height);
      commit(page);
      setShapes(opened.shapes);
      setSelId(null);
      setDesignName(name);
      openedName.current = name;
      setLiveName(name);
      onServer.current = new Set(opened.shapes.map((item) => item.id));
      setDesignNote(opened.foreign ? `Opened. ${opened.foreign} other thing${opened.foreign === 1 ? "" : "s"} in the file (paths, groups) stay untouched and are not shown here.` : "Opened.");
    } catch (failure) {
      setDesignNote(errorText(failure));
    } finally {
      setDesignBusy(false);
    }
  };
  /** Sends Tara the picture as it is now and opens a design the size of it, so what she draws lands on the photo. */
  const askTara = async () => {
    const text = asking.trim();
    if (!text) return;
    setDesignBusy(true);
    setDesignNote(null);
    try {
      let name = liveName;
      if (!name) {
        // eslint-disable-next-line react-hooks/purity
        name = `photo-${Math.random().toString(36).slice(2, 8)}`;
        await designClient.create(name, doc.width, doc.height, shapes);
        openedName.current = name;
        onServer.current = new Set(shapes.map((item) => item.id));
        dirty.current = false;
        setDesignName(name);
        setLiveName(name);
      }
      const picture = await chatPicture(await blobOf(shapes.length || pics.length ? merged() : doc), "Picture in the editor");
      const bitmap = await createImageBitmap(await dataBlob(picture.url));
      const seen = bitmap.width;
      bitmap.close();
      if (!attach(picture)) { setDesignNote("Four pictures are already waiting in the message box; remove one first."); return; }
      const k = Math.round((doc.width / seen) * 1000) / 1000;
      say(
        `My picture is attached. It is open in my Images editor as the design "${name}", ${doc.width}×${doc.height} px, and the design holds only the shapes drawn on top of the picture. ` +
        `The attached copy is ${seen} px wide, so multiply positions you read from it by ${k} to get design pixels. ` +
        `Draw with edit_design (put-shape, put-path, put-text; never start a sandbox): the editor shows each change live on my picture. ${text}`,
      );
      setAsking("");
      setDesignNote("Press send in the message box. Tara sees the picture and draws on it here.");
    } catch (failure) {
      setDesignNote(errorText(failure));
    } finally {
      setDesignBusy(false);
    }
  };
  /** What Tara sees with the next chat message while a design is live: the picture as it is now and where the design is. */
  const snapshot = useRef<() => Promise<{ picture: Picture | null; note: string }>>(async () => ({ picture: null, note: "" }));
  // eslint-disable-next-line react-hooks/refs
  snapshot.current = async () => {
    const picture = await chatPicture(await blobOf(shapes.length || pics.length ? merged() : doc), "Picture in the editor");
    const bitmap = await createImageBitmap(await dataBlob(picture.url));
    const seen = bitmap.width;
    bitmap.close();
    const k = Math.round((doc.width / seen) * 1000) / 1000;
    return {
      picture,
      note:
        `[My Images editor has the design "${liveName}" open, ${doc.width}×${doc.height} px, and the attached picture is what it shows now (${seen} px wide: multiply positions by ${k} for design pixels). ` +
        `The design holds only the shapes on top of the picture${selId ? `; I have shape "${selId}" selected, so "this" or "it" means that one` : ""}. If I ask you to draw, add, move or change something, read_design to find the shape's id and use edit_design on it (put-shape, put-path, put-text, set-property for x, y, width, height or style), never a sandbox; the editor shows each change live.]`,
    };
  };
  useEffect(() => {
    if (!liveName) return;
    usePanelStore.getState().setDesignLive(() => snapshot.current());
    return () => usePanelStore.getState().setDesignLive(null);
  }, [liveName]);
  const saveDesign = async () => {
    const name = designName.trim();
    if (!NAME.test(name)) { setDesignNote("Name it with letters, digits, - and _ (up to 60)."); return; }
    setDesignBusy(true);
    setDesignNote(null);
    try {
      if (openedName.current === name) {
        const keep = new Set(shapes.map((item) => item.id));
        await designClient.save(name, shapes, [...onServer.current].filter((id) => !keep.has(id)));
      } else {
        await designClient.create(name, doc.width, doc.height, shapes);
      }
      openedName.current = name;
      setLiveName(name);
      dirty.current = false;
      onServer.current = new Set(shapes.map((item) => item.id));
      setDesignNote("Saved. Tara can open it with her design tools.");
      setDesigns(null);
    } catch (failure) {
      setDesignNote(errorText(failure));
    } finally {
      setDesignBusy(false);
    }
  };

  // Live: what Tara draws arrives as a push; what is drawn here is written a moment after it changes.
  const pull = useCallback(async (name: string) => {
    if (dirty.current || drag.current || live.current.penId) { stale.current = true; return; }
    stale.current = false;
    // Tara's edits can push several times a second; only the latest read may land, or an older one could arrive last and undo it.
    const mine = ++pulls.current;
    try {
      const opened = await designClient.open(name);
      if (mine !== pulls.current) return;
      if (dirty.current || drag.current) { stale.current = true; return; }
      fromServer.current = true;
      onServer.current = new Set(opened.shapes.map((item) => item.id));
      setShapes(opened.shapes);
    } catch { /* the next push tries again */ }
  }, []);
  useEffect(() => {
    if (!opening) return;
    // The design is already open here: its own stream brings Tara's drawing in. Otherwise open it without asking.
    if (openedName.current === opening.name) { void pull(opening.name); return; }
    void openDesign(opening.name, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opening]);
  // Tara asked for a generated picture in a box: make it as the person (their credit) and lay it above the photo.
  const placed = useRef(0);
  useEffect(() => {
    if (!placing || placed.current === placing.n) return;
    placed.current = placing.n;
    setBusy("ai");
    setProblem(null);
    void (async () => {
      try {
        const made = await imagesClient.make(placing.prompt, placing.width >= placing.height * 1.3 ? "16:9" : placing.height >= placing.width * 1.3 ? "9:16" : "1:1");
        const canvas = await canvasFromBase64(made.picture, made.format);
        setPicId(`pic-${placing.n}`);
        setPics((list) => [...list, { id: `pic-${placing.n}`, canvas, x: placing.x, y: placing.y, width: placing.width, height: placing.height, visible: true, label: placing.prompt.slice(0, 30) }]);
        setMode("shapes");
        setShapeTool("pick");
      } catch (failure) {
        setProblem(errorText(failure));
      } finally {
        setBusy(null);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [placing]);
  // A picture opened here gets its live design at once, so Tara can draw on it with no step in between (signed out: skipped).
  useEffect(() => {
    if (opening || openedName.current) return;
    const name = `photo-${Math.random().toString(36).slice(2, 8)}`;
    let gone = false;
    void designClient.create(name, start.width, start.height, []).then(() => {
      if (gone || openedName.current) return;
      openedName.current = name;
      onServer.current = new Set();
      dirty.current = false;
      setDesignName(name);
      setLiveName(name);
    }, () => { /* no account or designs off: the editor works without */ });
    return () => { gone = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!liveName) return;
    const stop = new AbortController();
    void watchDesign(liveName, () => void pull(liveName), stop.signal);
    return () => stop.abort();
  }, [liveName, pull]);
  useEffect(() => {
    if (fromServer.current) { fromServer.current = false; return; }
    if (!liveName || openedName.current !== liveName || penId) return;
    // Nothing here and nothing on the server: no write to make (the core refuses an empty one), and Tara's drawing may come in.
    if (!shapes.length && !onServer.current.size) { dirty.current = false; return; }
    dirty.current = true;
    const timer = window.setTimeout(async () => {
      const now = live.current.shapes;
      const keep = new Set(now.map((item) => item.id));
      try {
        await designClient.save(liveName, now, [...onServer.current].filter((id) => !keep.has(id)));
        onServer.current = new Set(now.map((item) => item.id));
        dirty.current = now !== live.current.shapes;
        if (!dirty.current && stale.current) void pull(liveName);
      } catch (failure) {
        setDesignNote(errorText(failure));
      }
    }, 700);
    return () => window.clearTimeout(timer);
  }, [shapes, liveName, penId, pull]);

  const applyCrop = () => { if (crop && crop.width >= 1) commit(cropped(doc, crop)); };
  const applyText = () => {
    if (!textAt || !lettering.text.trim()) return;
    const out = copy();
    lettered(context(out), lettering, textAt);
    commit(out);
  };
  const applyAdjust = () => {
    const target = pics.find((item) => item.id === picId);
    if (target) {
      let one = changed(adjust) && filters() ? adjusted(target.canvas, adjust) : target.canvas;
      if (sharp) one = sharpened(one, sharp / 100);
      changePic(target.id, one);
      setAdjust(NEUTRAL);
      setSharp(0);
      return;
    }
    if (selection) {
      let whole = changed(adjust) && filters() ? adjusted(doc, adjust) : doc;
      if (sharp) whole = sharpened(whole, sharp / 100);
      const out = canvasOf(doc.width, doc.height);
      const draw = context(out);
      draw.drawImage(doc, 0, 0);
      draw.drawImage(whole, selection.x, selection.y, selection.width, selection.height, selection.x, selection.y, selection.width, selection.height);
      commit(out);
      return;
    }
    let out = changed(adjust) ? (filters() ? adjusted(doc, adjust) : doc) : doc;
    if (sharp) out = sharpened(out, sharp / 100);
    if (out !== doc) commit(out);
  };
  const applyExtend = (withColour: boolean) => {
    if (!ext) return;
    const sides = sidesOf(ext, doc);
    if (sides.left + sides.right + sides.up + sides.down === 0) return;
    commit(extended(doc, sides, withColour ? fill : null));
  };
  const runAi = async () => {
    setBusy("ai");
    setProblem(null);
    try {
      const input: EditInput = {};
      if (spec.prompt && (spec.prompt === "needed" || prompt.trim())) input.prompt = prompt;
      if (spec.find) input.find = find;
      if (spec.mask) input.mask = await maskInput();
      const { picture } = await base64Of(mergeShapes());
      const made = await imagesClient.edit(ai, picture, input);
      commit(await canvasFromBase64(made.picture, made.format));
    } catch (failure) {
      setProblem(errorText(failure));
    } finally {
      setBusy(null);
    }
  };
  const changePic = (id: string, canvas: HTMLCanvasElement) => setPics((list) => list.map((pic) => (pic.id === id ? { ...pic, canvas } : pic)));
  /** Cuts the subject out of the chosen picture layer on the core (Stability), as the person. */
  const pictureAi = async (id: string) => {
    const pic = live.current.pics.find((item) => item.id === id);
    if (!pic) return;
    setBusy("ai");
    setProblem(null);
    try {
      const { picture } = await base64Of(pic.canvas);
      const made = await imagesClient.edit("background", picture, {});
      changePic(id, await canvasFromBase64(made.picture, made.format));
    } catch (failure) {
      setProblem(errorText(failure));
    } finally {
      setBusy(null);
    }
  };
  /** Free, in the browser: makes the plain colour around the edges see-through. */
  const pictureClear = (id: string, tolerance: number) => {
    const pic = live.current.pics.find((item) => item.id === id);
    if (!pic) return;
    const w = pic.canvas.width, h = pic.canvas.height;
    const copy = canvasOf(w, h);
    context(copy).drawImage(pic.canvas, 0, 0);
    const image = context(copy).getImageData(0, 0, w, h);
    const d = image.data;
    const corners = [0, (w - 1) * 4, (h - 1) * w * 4, ((h - 1) * w + w - 1) * 4];
    const base = [0, 1, 2].map((k) => Math.round(corners.reduce((sum, at) => sum + d[at + k]!, 0) / 4));
    const near = (at: number) => d[at + 3]! < 8 || Math.hypot(d[at]! - base[0]!, d[at + 1]! - base[1]!, d[at + 2]! - base[2]!) <= tolerance;
    const seen = new Uint8Array(w * h);
    const stack: number[] = [];
    for (let x = 0; x < w; x++) stack.push(x, (h - 1) * w + x);
    for (let y = 0; y < h; y++) stack.push(y * w, y * w + w - 1);
    while (stack.length) {
      const at = stack.pop()!;
      if (seen[at] || !near(at * 4)) continue;
      seen[at] = 1;
      d[at * 4 + 3] = 0;
      const x = at % w;
      if (x > 0) stack.push(at - 1);
      if (x < w - 1) stack.push(at + 1);
      if (at >= w) stack.push(at - w);
      if (at < (h - 1) * w) stack.push(at + w);
    }
    context(copy).putImageData(image, 0, 0);
    changePic(id, copy);
  };
  const resizePic = (id: string, factor: number) => setPics((list) => list.map((pic) => {
    if (pic.id !== id) return pic;
    const width = Math.max(8, Math.round(pic.width * factor)), height = Math.max(8, Math.round(pic.height * factor));
    return { ...pic, x: Math.round(pic.x + (pic.width - width) / 2), y: Math.round(pic.y + (pic.height - height) / 2), width, height };
  }));
  const flipPic = (id: string) => {
    const pic = live.current.pics.find((item) => item.id === id);
    if (!pic) return;
    const out = canvasOf(pic.canvas.width, pic.canvas.height);
    const c = context(out);
    c.translate(out.width, 0);
    c.scale(-1, 1);
    c.drawImage(pic.canvas, 0, 0);
    changePic(id, out);
  };
  /** The painted area, or else the selection, as a black and white picture the size of the one sent. */
  const maskInput = async () => {
    const out = canvasOf(doc.width, doc.height);
    const m = context(out);
    if (painted && mask.current) m.drawImage(mask.current, 0, 0);
    else {
      m.fillStyle = "#000";
      m.fillRect(0, 0, out.width, out.height);
      if (selection) { m.fillStyle = "#fff"; m.fillRect(selection.x, selection.y, selection.width, selection.height); }
    }
    const url = out.toDataURL("image/png");
    return url.slice(url.indexOf(",") + 1);
  };
  const unpaint = () => {
    if (!mask.current || !tint.current) return;
    context(tint.current).clearRect(0, 0, tint.current.width, tint.current.height);
    const m = context(mask.current);
    m.fillStyle = "#000";
    m.fillRect(0, 0, mask.current.width, mask.current.height);
    setPainted(false);
    schedule();
  };

  const save = async () => {
    setBusy("keep");
    setProblem(null);
    // Changed layers need a new key, or the server answers with the file it already kept.
    const sent = sentLayers.current;
    if (sent && (sent.shapes !== shapes || sent.pics !== pics)) once.current = crypto.randomUUID();
    sentLayers.current = { shapes, pics };
    try {
      const kept = await imagesClient.keep(await blobOf(shapes.length || pics.length ? merged() : doc), prompt.slice(0, 40) || "picture", once.current);
      setSavedAs({ kept, shapes, pics });
    } catch (failure) {
      setProblem(errorText(failure));
    } finally {
      setBusy(null);
    }
  };
  const download = async () => {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(await blobOf(shapes.length || pics.length ? merged() : doc));
    link.download = "picture.png";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 4000);
  };

  // ------------------------------------------------------------------------------------------ pointer

  const where = (event: { clientX: number; clientY: number }): Pt => {
    const b = area.current!.getBoundingClientRect();
    return { x: event.clientX - b.left, y: event.clientY - b.top };
  };
  const hitHandle = (b: Box, p: Pt, touch: boolean): Handle | null => {
    const near = (touch ? 22 : 12) / live.current.view.zoom;
    let best: Handle | null = null;
    let least = near;
    for (const h of HANDLES) {
      const c = handleAt(b, h);
      const d = Math.hypot(c.x - p.x, c.y - p.y);
      if (d <= least) { least = d; best = h; }
    }
    return best;
  };

  const down = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    root.current?.focus({ preventScroll: true });
    const L = live.current;
    const screen = where(event);
    event.currentTarget.setPointerCapture(event.pointerId);
    pointers.current.set(event.pointerId, screen);
    if (pointers.current.size === 2) {
      // A second finger turns whatever was happening into a pinch.
      stroke.current = null;
      drag.current = null;
      const [a, b] = [...pointers.current.values()] as [Pt, Pt];
      pinch.current = { distance: Math.hypot(a.x - b.x, a.y - b.y) || 1, centre: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, view: L.view };
      schedule();
      return;
    }
    const p = toPicture(L.view, screen);
    const touch = event.pointerType === "touch";
    if (event.button === 1 || space.current || L.mode === "hand") {
      drag.current = { kind: "pan", from: screen, view: L.view };
      moved.current = true;
      return;
    }
    if (event.button !== 0) return;

    // Shapes lie above the picture, so the eraser takes the shape under it first (one click, one shape); else it rubs the picture.
    const under = L.mode === "eraser" ? hit(context(L.doc), L.shapes, p, (touch ? 16 : 7) / L.view.zoom) : null;
    if (under) {
      dropShape(under.id);
      return;
    }
    // With a live design the brush draws a vector stroke: a shape in the shared file, so Tara sees it as it is drawn and can move or hide it.
    if (L.mode === "brush" && L.inked && !L.selection) {
      const node = { x: p.x, y: p.y, ax: p.x, ay: p.y, bx: p.x, by: p.y };
      const made = newShape("path", { fill: null, stroke: L.brush.color, strokeWidth: Math.max(1, Math.round(L.brush.size)), path: { closed: false, nodes: [node, { ...node }] } });
      if (addShape(made)) { drag.current = { kind: "ink", id: made.id }; return; }
    }
    if (L.mode === "brush" || L.mode === "eraser") {
      const s = new Stroke(L.doc, L.brush, L.mode === "eraser", L.selection);
      s.add(p);
      stroke.current = s;
      drag.current = { kind: "stroke" };
    } else if (L.mode === "ai" && L.ai.mask) {
      drag.current = { kind: "mask", last: p };
      paintMask(p, p);
    } else if (L.mode === "select" || (L.mode === "adjust" && !L.picId)) {
      drag.current = { kind: "select", from: p };
      setSelection(null);
    } else if (L.mode === "crop" && L.crop) {
      const h = hitHandle(L.crop, p, touch);
      if (h) drag.current = { kind: "handle", handle: h, of: "crop" };
      else if (inside(L.crop, p)) drag.current = { kind: "move", offset: { x: p.x - L.crop.x, y: p.y - L.crop.y }, of: "crop" };
    } else if (L.mode === "extend" && L.ext) {
      const h = hitHandle(L.ext, p, touch);
      if (h) drag.current = { kind: "handle", handle: h, of: "extend" };
    } else if (L.mode === "shapes") {
      const slop = (touch ? 16 : 7) / L.view.zoom;
      const chosen = L.shapes.find((item) => item.id === L.selId);
      if (L.shapeTool === "pick") {
        if (chosen?.kind === "line") {
          const a = { x: chosen.x, y: chosen.y };
          const b = { x: chosen.x + chosen.width, y: chosen.y + chosen.height };
          const nearA = Math.hypot(p.x - a.x, p.y - a.y) <= slop * 1.6;
          const nearB = Math.hypot(p.x - b.x, p.y - b.y) <= slop * 1.6;
          if (nearA || nearB) { drag.current = { kind: "line-end", id: chosen.id, end: nearA ? 0 : 1, fixed: nearA ? b : a }; schedule(); return; }
        } else if (chosen && chosen.kind !== "text" && chosen.kind !== "path") {
          const h = hitHandle(boundsOf(chosen), p, touch);
          if (h) { drag.current = { kind: "shape-size", id: chosen.id, handle: h }; schedule(); return; }
        }
        const found = hit(context(L.doc), L.shapes, p, slop);
        setSelId(found?.id ?? null);
        if (found) { setPicId(null); drag.current = { kind: "shape-move", id: found.id, last: p }; }
        else {
          const under = [...L.pics].reverse().find((pic) => pic.visible && p.x >= pic.x && p.x <= pic.x + pic.width && p.y >= pic.y && p.y <= pic.y + pic.height);
          setPicId(under?.id ?? null);
          if (under) drag.current = { kind: "pic-move", id: under.id, last: p };
        }
      } else if (L.shapeTool === "path") {
        const pending = L.shapes.find((item) => item.id === L.penId);
        const first = pending?.path?.nodes[0];
        if (pending?.path && first && pending.path.nodes.length >= 3 && Math.hypot(p.x - first.x, p.y - first.y) <= slop * 1.6) {
          setShapes((list) => list.map((item) => (item.id === pending.id ? { ...item, fill: L.ink.fill, path: { ...pending.path!, closed: true } } : item)));
          setPenId(null); setShapeTool("pick");
        } else if (pending?.path) {
          const q = { x: p.x, y: p.y, ax: p.x, ay: p.y, bx: p.x, by: p.y };
          setShapes((list) => list.map((item) => (item.id === pending.id ? { ...item, path: { ...pending.path!, nodes: [...pending.path!.nodes, q] } } : item)));
          drag.current = { kind: "pen-handle", id: pending.id, index: pending.path.nodes.length, from: p };
        } else {
          const made = newShape("path", { fill: null, stroke: L.ink.stroke, strokeWidth: Math.max(2, L.ink.strokeWidth), path: { closed: false, nodes: [{ x: p.x, y: p.y, ax: p.x, ay: p.y, bx: p.x, by: p.y }] } });
          if (addShape(made)) { setPenId(made.id); drag.current = { kind: "pen-handle", id: made.id, index: 0, from: p }; }
        }
      } else if (L.shapeTool === "text") {
        if (addShape(newShape("text", { x: Math.round(p.x), y: Math.round(p.y), fill: L.ink.fill, fontSize: L.ink.fontSize }))) setShapeTool("pick");
      } else {
        const made = newShape(L.shapeTool, { x: p.x, y: p.y, width: 0, height: 0, fill: L.shapeTool === "line" ? null : L.ink.fill, stroke: L.shapeTool === "line" ? L.ink.stroke : null, strokeWidth: L.shapeTool === "line" ? L.ink.strokeWidth : 0 });
        if (addShape(made)) drag.current = { kind: "shape-make", id: made.id, from: p };
      }
    } else if (L.mode === "text") {
      const there = L.textAt && inside(letterBox(context(L.doc), L.lettering, L.textAt), p);
      if (there && L.textAt) drag.current = { kind: "move", offset: { x: p.x - L.textAt.x, y: p.y - L.textAt.y }, of: "text" };
      else setTextAt({ x: Math.round(p.x), y: Math.round(p.y) });
    }
    schedule();
  };

  const paintMask = (from: Pt, to: Pt) => {
    const size = live.current.brush.size;
    for (const [canvas, colour] of [[tint.current, "rgba(255, 40, 90, 0.55)"], [mask.current, "#fff"]] as const) {
      const c = canvas && context(canvas);
      if (!c) continue;
      c.strokeStyle = colour;
      c.fillStyle = colour;
      c.lineWidth = size;
      c.lineCap = "round";
      c.beginPath();
      c.moveTo(from.x, from.y);
      c.lineTo(to.x, to.y);
      c.stroke();
    }
    setPainted(true);
  };

  const dragMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const L = live.current;
    const screen = where(event);
    hover.current = screen;
    if (pointers.current.has(event.pointerId)) pointers.current.set(event.pointerId, screen);
    if (pinch.current && pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()] as [Pt, Pt];
      const distance = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      const centre = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const base = pinch.current;
      const zoomed = zoomAt(base.view, base.centre, base.view.zoom * (distance / base.distance));
      moved.current = true;
      setView({ ...zoomed, x: zoomed.x + centre.x - base.centre.x, y: zoomed.y + centre.y - base.centre.y });
      return;
    }
    const d = drag.current;
    if (!d) { schedule(); return; }
    const p = toPicture(L.view, screen);
    const size = { width: L.doc.width, height: L.doc.height };
    switch (d.kind) {
      case "pan":
        setView({ ...d.view, x: d.view.x + screen.x - d.from.x, y: d.view.y + screen.y - d.from.y });
        break;
      case "stroke": {
        // Coalesced events give every point the pointer passed, so a quick swipe is still smooth.
        const events = event.nativeEvent.getCoalescedEvents?.() ?? [];
        for (const e of events.length ? events : [event.nativeEvent]) stroke.current?.add(toPicture(L.view, where(e)));
        schedule();
        break;
      }
      case "ink": {
        const events = event.nativeEvent.getCoalescedEvents?.() ?? [];
        const points = (events.length ? events : [event.nativeEvent]).map((e) => toPicture(L.view, where(e)));
        setShapes((list) => list.map((item) => {
          if (item.id !== d.id || !item.path) return item;
          const nodes = [...item.path.nodes];
          for (const q of points) {
            const last = nodes[nodes.length - 1]!;
            if (Math.hypot(q.x - last.x, q.y - last.y) < 2 / L.view.zoom) continue;
            const x = Math.round(q.x * 10) / 10, y = Math.round(q.y * 10) / 10;
            nodes.push({ x, y, ax: x, ay: y, bx: x, by: y });
          }
          return { ...item, path: { ...item.path, nodes } };
        }));
        break;
      }
      case "mask":
        paintMask(d.last, p);
        drag.current = { kind: "mask", last: p };
        schedule();
        break;
      case "select": {
        const b = normalised(d.from, p);
        const x = Math.max(0, b.x);
        const y = Math.max(0, b.y);
        setSelection(round({ x, y, width: Math.min(size.width, b.x + b.width) - x, height: Math.min(size.height, b.y + b.height) - y }));
        break;
      }
      case "handle":
        if (d.of === "crop" && L.crop) setCrop(round(dragHandle(L.crop, d.handle, p, { x: 0, y: 0, ...size }, L.ratio)));
        else if (d.of === "extend" && L.ext) setExt(round(grown(dragHandle(L.ext, d.handle, p, null, null), size)));
        break;
      case "pic-move":
        {
          const dx = p.x - d.last.x, dy = p.y - d.last.y;
          d.last = p;
          setPics((list) => list.map((item) => (item.id === d.id ? { ...item, x: item.x + dx, y: item.y + dy } : item)));
        }
        break;
      case "shape-move":
        {
          const dx = p.x - d.last.x, dy = p.y - d.last.y;
          d.last = p;
          setShapes((list) => list.map((item) => (item.id === d.id ? { ...item, x: item.x + dx, y: item.y + dy, path: item.path ? shiftPath(item.path, dx, dy) : null } : item)));
        }
        break;
      case "pen-handle":
        if (Math.hypot(p.x - d.from.x, p.y - d.from.y) > 3 / L.view.zoom) {
          setShapes((list) => list.map((item) => {
            if (item.id !== d.id || !item.path) return item;
            const nodes = item.path.nodes.map((q, i) => (i === d.index ? { ...q, bx: p.x, by: p.y, ax: 2 * q.x - p.x, ay: 2 * q.y - p.y } : q));
            return { ...item, path: { ...item.path, nodes } };
          }));
        }
        break;
      case "shape-size": {
        const old = L.shapes.find((item) => item.id === d.id);
        if (old) { const b = round(dragHandle(boundsOf(old), d.handle, p, null, null)); setShapes((list) => list.map((item) => (item.id === d.id ? { ...item, ...b } : item))); }
        break;
      }
      case "shape-make":
        setShapes((list) => list.map((item) => (item.id === d.id ? { ...item, width: Math.round(p.x - d.from.x), height: Math.round(p.y - d.from.y) } : item)));
        break;
      case "line-end":
        setShapes((list) => list.map((item) => {
          if (item.id !== d.id) return item;
          const x = Math.round(p.x), y = Math.round(p.y);
          return d.end === 0 ? { ...item, x, y, width: d.fixed.x - x, height: d.fixed.y - y } : { ...item, width: x - item.x, height: y - item.y };
        }));
        break;
      case "move":
        if (d.of === "crop" && L.crop) setCrop(round(keptBox({ ...L.crop, x: p.x - d.offset.x, y: p.y - d.offset.y }, { x: 0, y: 0, ...size })));
        else if (d.of === "text") setTextAt({ x: Math.round(p.x - d.offset.x), y: Math.round(p.y - d.offset.y) });
        break;
    }
  };

  const up = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    pointers.current.delete(event.pointerId);
    if (pointers.current.size < 2) pinch.current = null;
    const d = drag.current;
    drag.current = null;
    if (d?.kind === "stroke" && stroke.current) {
      const out = copy();
      stroke.current.paintOnto(context(out));
      stroke.current = null;
      commit(out);
    }
    if (d?.kind === "shape-make") {
      setShapes((list) => list.map((item) => {
        if (item.id !== d.id) return item;
        if (item.kind === "line") return Math.hypot(item.width, item.height) < 3 ? { ...item, width: 160, height: 0 } : item;
        const b = boundsOf(item);
        return b.width < 3 && b.height < 3 ? { ...item, x: Math.round(item.x), y: Math.round(item.y), width: 160, height: 100 } : { ...item, ...round(b) };
      }));
      setShapeTool("pick");
    }
    if (d?.kind === "select") setSelection((box) => (box && box.width > 2 && box.height > 2 ? box : null));
    schedule();
  };

  // ------------------------------------------------------------------------------------------ keys

  const key = (event: React.KeyboardEvent) => {
    const target = event.target as HTMLElement;
    if (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable) {
      if (event.key === "Escape") root.current?.focus();
      return;
    }
    const mod = event.ctrlKey || event.metaKey;
    if (mod && event.key.toLowerCase() === "z") { event.preventDefault(); void travel(event.shiftKey ? 1 : -1); return; }
    if (mod && event.key.toLowerCase() === "y") { event.preventDefault(); void travel(1); return; }
    if (event.key === " ") { space.current = true; event.preventDefault(); return; }
    if (penId && (event.key === "Enter" || event.key === "Escape")) { event.preventDefault(); finishPen(); return; }
    if ((event.key === "Delete" || event.key === "Backspace") && mode === "shapes" && selId) { event.preventDefault(); dropShape(); return; }
    if (event.key === "Enter") {
      if (mode === "crop") applyCrop();
      else if (mode === "text") applyText();
      else if (mode === "adjust") applyAdjust();
      return;
    }
    if (event.key === "Escape") { setSelection(null); setTextAt(null); if (mode === "crop") setCrop({ x: 0, y: 0, width: doc.width, height: doc.height }); return; }
    if (event.key === "+" || event.key === "=") { nudge(1.25); return; }
    if (event.key === "-") { nudge(0.8); return; }
    if (event.key === "0") { moved.current = false; fit(doc); return; }
    if (event.key === "[" || event.key === "]") {
      setBrush((b) => ({ ...b, size: Math.max(1, Math.min(400, Math.round(b.size * (event.key === "]" ? 1.2 : 0.83)))) }));
      return;
    }
    const wanted = TOOL_LIST.find((tool) => tool.key.toLowerCase() === event.key.toLowerCase());
    if (wanted && !mod) choose(wanted.id);
  };
  const nudge = (by: number) => {
    const middle = { x: area2().width / 2, y: area2().height / 2 };
    moved.current = true;
    setView((v) => zoomAt(v, middle, v.zoom * by));
  };

  // ------------------------------------------------------------------------------------------ panels

  const note = (text: string) => <p className="text-xs text-muted-foreground">{text}</p>;
  const slider = (label: string, value: number, min: number, max: number, onChange: (value: number) => void, show?: string) => (
    <label className="flex flex-col gap-1 text-xs text-muted-foreground">
      <span className="flex justify-between"><span>{label}</span><span className="tabular-nums">{show ?? value}</span></span>
      <input type="range" min={min} max={max} value={value} onChange={(event) => onChange(Number(event.target.value))} className="h-6 w-full accent-[var(--accent-color,#0a84ff)]" />
    </label>
  );
  const colour = (label: string, value: string, onChange: (value: string) => void) => (
    <label className="flex items-center gap-2 text-xs text-muted-foreground">
      <input type="color" value={value} onChange={(event) => onChange(event.target.value)} aria-label={label} className="size-10 cursor-pointer rounded-md border bg-transparent p-0.5" />{label}
    </label>
  );
  const chip = (label: string, on: boolean, onClick: () => void) => (
    <Button key={label} type="button" size="sm" variant={on ? "accent" : "outline"} aria-pressed={on} className="h-9" onClick={onClick}>{label}</Button>
  );

  const sides = sidesOf(ext, doc);
  const grew = sides.left + sides.right + sides.up + sides.down > 0;
  const aiReady = busy === null && (!spec.prompt || spec.prompt === "optional" || prompt.trim().length >= 3) && (!spec.find || find.trim().length > 0) && (!spec.mask || painted || !!selection);

  const extendWithAi = async () => {
    setBusy("ai");
    setProblem(null);
    try {
      const { picture } = await base64Of(mergeShapes());
      const made = await imagesClient.edit("outpaint", picture, { prompt, ...sidesOf(ext, doc) });
      commit(await canvasFromBase64(made.picture, made.format));
    } catch (failure) {
      setProblem(errorText(failure));
    } finally {
      setBusy(null);
    }
  };

  const panel = (() => {
    switch (mode) {
      case "hand":
        return <>{note("Drag to move around the picture. Scroll or pinch to zoom. Hold Space with any tool to move.")}</>;
      case "brush":
      case "eraser":
        return <>
          {slider("Size", brush.size, 1, 400, (size) => setBrush({ ...brush, size }), `${brush.size} px`)}
          {slider("Softness", Math.round(brush.softness * 100), 0, 100, (v) => setBrush({ ...brush, softness: v / 100 }), `${Math.round(brush.softness * 100)}%`)}
          {slider("Opacity", Math.round(brush.opacity * 100), 5, 100, (v) => setBrush({ ...brush, opacity: v / 100 }), `${Math.round(brush.opacity * 100)}%`)}
          {mode === "brush" ? colour("Colour", brush.color, (value) => setBrush({ ...brush, color: value })) : null}
          {note(mode === "eraser" ? "Rubs the picture out to empty. Save as PNG keeps it empty." : selection ? "Painting stays inside the selection." : "Tip: [ and ] change the size.")}
        </>;
      case "select":
        return <>
          {note(selection ? `${selection.width} × ${selection.height} px selected.` : "Drag a box on the picture.")}
          <div className="flex flex-wrap gap-1">
            <Button type="button" size="sm" variant="outline" className="h-9" onClick={() => setSelection({ x: 0, y: 0, width: doc.width, height: doc.height })}>All</Button>
            <Button type="button" size="sm" variant="outline" className="h-9" disabled={!selection} onClick={() => setSelection(null)}>None</Button>
            <Button type="button" size="sm" variant="outline" className="h-9" disabled={!selection} onClick={() => selection && commit(cropped(doc, selection))}><Crop aria-hidden="true" />Crop to it</Button>
            <Button type="button" size="sm" variant="outline" className="h-9" disabled={!selection} onClick={() => selection && commit(cleared(doc, selection))}>Empty it</Button>
          </div>
          {colour("Fill colour", fill, setFill)}
          <Button type="button" size="sm" variant="outline" className="h-9" disabled={!selection} onClick={() => commit(filled(doc, selection, fill))}>Fill it</Button>
          {note("A selection also limits the brush, and marks the area for Paint and change, Erase and the other AI tools.")}
        </>;
      case "crop":
        return <>
          <div className="flex flex-wrap gap-1" role="group" aria-label="Shape">
            {RATIOS.map((item) => chip(item.label, ratio === item.value, () => { setRatio(item.value); if (item.value) setCrop(round(boxOfRatio(doc.width, doc.height, item.value))); }))}
          </div>
          {note(crop ? `${crop.width} × ${crop.height} px. Drag the corners; drag inside to move.` : "")}
          <div className="flex gap-2">
            <Button type="button" variant="accent" className="h-10" onClick={applyCrop}><Check aria-hidden="true" />Crop</Button>
            <Button type="button" variant="outline" className="h-10" onClick={() => setCrop({ x: 0, y: 0, width: doc.width, height: doc.height })}>Reset</Button>
          </div>
        </>;
      case "text":
        return <>
          <Textarea rows={2} maxLength={400} value={lettering.text} onChange={(event) => setLettering({ ...lettering, text: event.target.value })} aria-label="Text" />
          {slider("Size", lettering.size, 8, Math.max(200, Math.round(doc.width / 2)), (size) => setLettering({ ...lettering, size }), `${lettering.size} px`)}
          <div className="flex flex-wrap items-center gap-1">
            {colour("Colour", lettering.color, (value) => setLettering({ ...lettering, color: value }))}
            {chip("Bold", lettering.bold, () => setLettering({ ...lettering, bold: !lettering.bold }))}
            {chip("Italic", lettering.italic, () => setLettering({ ...lettering, italic: !lettering.italic }))}
          </div>
          <select aria-label="Font" value={lettering.font} onChange={(event) => setLettering({ ...lettering, font: event.target.value })} className="h-10 rounded-md border bg-background px-2 text-sm" style={{ font: fontOf(lettering, 0.4) }}>
            {FONTS.map((font) => <option key={font} value={font} style={{ fontFamily: font }}>{font.split(",")[0]!.replaceAll("'", "")}</option>)}
          </select>
          {note(textAt ? "Drag the text to place it." : "Tap the picture where the text goes.")}
          <div className="flex gap-2">
            <Button type="button" variant="accent" className="h-10" disabled={!textAt || !lettering.text.trim()} onClick={applyText}><Check aria-hidden="true" />Place</Button>
            <Button type="button" variant="outline" className="h-10" disabled={!textAt} onClick={() => setTextAt(null)}>Cancel</Button>
          </div>
        </>;
      case "shapes": {
        const sel = shapes.find((item) => item.id === selId);
        const tools: [ShapeTool, string, typeof Square][] = [["pick", "Pick", MousePointer2], ["rect", "Rectangle", Square], ["ellipse", "Ellipse", Circle], ["line", "Line", Minus], ["path", "Pen (curves)", PenTool], ["text", "Text", Type]];
        return <>
          <div className="flex flex-wrap gap-1" role="group" aria-label="Shape tool">
            {tools.map(([id, label, Icon]) => (
              <Button key={id} type="button" size="icon" variant={shapeTool === id ? "accent" : "outline"} aria-pressed={shapeTool === id} aria-label={label} title={label} className="size-10" onClick={() => setShapeTool(id)}><Icon aria-hidden="true" /></Button>
            ))}
          </div>
          {note(shapeTool === "path" ? "Click to add points; drag to curve. Click the first point to close, or press Enter to finish." : shapeTool === "pick" ? (sel ? "Drag to move; drag a corner to resize. Delete removes it." : "Tap a shape to select it, or pick a shape tool and drag on the picture.") : "Drag on the picture to draw it (a tap makes a standard size).")}
          {sel?.kind !== "line" ? colour("Fill", sel?.fill ?? ink.fill, (value) => edit({ fill: value })) : null}
          {sel?.kind !== "text" ? <>
            {colour("Outline", sel?.stroke ?? ink.stroke, (value) => edit({ stroke: value }))}
            {slider("Outline width", sel?.strokeWidth ?? ink.strokeWidth, 0, 60, (value) => edit({ strokeWidth: value }), `${sel?.strokeWidth ?? ink.strokeWidth} px`)}
          </> : null}
          {sel?.kind === "rect" ? slider("Corner radius", sel.radius, 0, Math.max(10, Math.round(Math.min(Math.abs(sel.width), Math.abs(sel.height)) / 2)), (value) => edit({ radius: value }), `${sel.radius} px`) : null}
          {sel?.kind === "text" ? <>
            <Textarea rows={2} maxLength={400} value={sel.text} onChange={(event) => edit({ text: event.target.value })} aria-label="Words" />
            {slider("Size", sel.fontSize, 8, Math.max(200, Math.round(doc.width / 2)), (value) => edit({ fontSize: value }), `${sel.fontSize} px`)}
            <div className="flex gap-1">{chip("Bold", sel.bold, () => edit({ bold: !sel.bold }))}</div>
          </> : null}
          <div className="flex flex-wrap gap-1">
            <Button type="button" size="sm" variant="outline" className="h-9" disabled={!sel} onClick={() => reorder(1)}>Forward</Button>
            <Button type="button" size="sm" variant="outline" className="h-9" disabled={!sel} onClick={() => reorder(-1)}>Back</Button>
            <Button type="button" size="sm" variant="outline" className="h-9" disabled={!sel} onClick={() => dropShape()}><Trash2 aria-hidden="true" />Delete</Button>
            <Button type="button" size="sm" variant="outline" className="h-9" disabled={!shapes.length && !pics.length} onClick={() => mergeShapes()}>Paint into picture</Button>
          </div>
          {(() => {
            const chosen = pics.find((item) => item.id === picId);
            if (!chosen) return null;
            return (
              <div className="flex flex-col gap-2 rounded-md border border-primary p-2">
                <span className="truncate text-xs font-medium">Picture: {chosen.label}</span>
                <div className="flex flex-wrap gap-1">
                  <Button type="button" size="sm" variant="accent" className="h-9" disabled={busy === "ai"} onClick={() => void pictureAi(chosen.id)}>Remove background</Button>
                  <Button type="button" size="sm" variant="outline" className="h-9" onClick={() => pictureClear(chosen.id, 40)}>Clear plain edges (free)</Button>
                  <Button type="button" size="sm" variant="outline" className="h-9" onClick={() => resizePic(chosen.id, 1.15)}>Bigger</Button>
                  <Button type="button" size="sm" variant="outline" className="h-9" onClick={() => resizePic(chosen.id, 1 / 1.15)}>Smaller</Button>
                  <Button type="button" size="sm" variant="outline" className="h-9" onClick={() => flipPic(chosen.id)}>Flip</Button>
                  <Button type="button" size="sm" variant="outline" className="h-9" onClick={() => { setPics((list) => list.filter((pic) => pic.id !== chosen.id)); setPicId(null); }}><Trash2 aria-hidden="true" />Delete</Button>
                </div>
                {note("Drag it on the picture to move it. Remove background asks the core and spends a little credit.")}
              </div>
            );
          })()}
          <div className="flex flex-col gap-1 border-t pt-2">
            <span className="text-xs font-medium">Layers{shapes.length ? ` (${shapes.length})` : ""}</span>
            <label className="inline-flex h-10 w-fit cursor-pointer items-center gap-2 rounded-md border px-3 text-sm">
              <ImagePlus aria-hidden="true" className="size-4" />Add a picture
              <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (!file) return;
                void canvasFromBlob(file).then((canvas) => {
                  const d = live.current.doc;
                  const scale = Math.min(1, (d.width * 0.5) / canvas.width, (d.height * 0.5) / canvas.height);
                  const width = Math.round(canvas.width * scale), height = Math.round(canvas.height * scale);
                  const newId = `pic-${crypto.randomUUID().slice(0, 8)}`;
                  setPicId(newId);
                  setPics((list) => [...list, { id: newId, canvas, x: Math.round((d.width - width) / 2), y: Math.round((d.height - height) / 2), width, height, visible: true, label: file.name.slice(0, 30) }]);
                  setMode("shapes");
                  setShapeTool("pick");
                }, () => setProblem("That file could not be read as a picture."));
              }} />
            </label>
            {pics.length ? (
              <ul className="flex flex-col gap-1" aria-label="Pictures above the photo">
                {[...pics].reverse().map((item) => (
                  <li key={item.id} className="flex items-center gap-1 rounded-md border pl-2">
                    <button type="button" className={`min-h-10 flex-1 truncate text-left text-sm ${item.id === picId ? "font-medium text-primary" : ""}`} aria-pressed={item.id === picId} onClick={() => { setShapeTool("pick"); setSelId(null); setPicId(item.id); }}>Picture: {item.label}</button>
                    <Button type="button" size="sm" variant="ghost" className="h-10" onClick={() => setPics((list) => list.map((pic) => (pic.id === item.id ? { ...pic, visible: !pic.visible } : pic)))}>{item.visible ? "Hide" : "Show"}</Button>
                    <Button type="button" size="icon" variant="ghost" className="size-10" aria-label="Delete picture layer" onClick={() => setPics((list) => list.filter((pic) => pic.id !== item.id))}><Trash2 aria-hidden="true" /></Button>
                  </li>
                ))}
              </ul>
            ) : null}
            {shapes.length ? (
              <ul className="flex max-h-48 flex-col gap-1 overflow-y-auto" aria-label="Layers, top first">
                {[...shapes].reverse().map((item, row, all) => (
                  <li key={item.id} className={`flex items-center gap-1 rounded-md border pl-2 ${item.id === selId ? "border-primary bg-accent/40" : ""}`}>
                    <button type="button" className="min-h-10 flex-1 truncate text-left text-sm" aria-pressed={item.id === selId} onClick={() => { setShapeTool("pick"); setSelId(item.id); }}>
                      {item.kind === "text" ? `Text: ${item.text.slice(0, 24) || "(empty)"}` : { rect: "Rectangle", ellipse: "Ellipse", line: "Line", path: "Path" }[item.kind]}
                    </button>
                    <Button type="button" size="icon" variant="ghost" className="size-10" aria-label="Move up" disabled={row === 0} onClick={() => reorder(1, item.id)}><ArrowUp aria-hidden="true" /></Button>
                    <Button type="button" size="icon" variant="ghost" className="size-10" aria-label="Move down" disabled={row === all.length - 1} onClick={() => reorder(-1, item.id)}><ArrowDown aria-hidden="true" /></Button>
                    <Button type="button" size="icon" variant="ghost" className="size-10" aria-label="Delete layer" onClick={() => dropShape(item.id)}><Trash2 aria-hidden="true" /></Button>
                  </li>
                ))}
              </ul>
            ) : note("Shapes you or Tara draw show here, top first.")}
          </div>
          <div className="flex flex-col gap-2 border-t pt-2">
            <span className="text-xs font-medium">Design file</span>
            <Input value={designName} maxLength={60} onChange={(event) => setDesignName(event.target.value)} placeholder="Name (letters, digits, - _)" aria-label="Design name" className="h-10" />
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="accent" className="h-10" disabled={designBusy || !designName.trim()} onClick={() => void saveDesign()}><Save aria-hidden="true" />Save design</Button>
              <Button type="button" variant="outline" className="h-10" disabled={designBusy} onClick={() => void loadDesigns()}><FolderOpen aria-hidden="true" />Open…</Button>
            </div>
            {designs ? (designs.length ? <div className="flex flex-wrap gap-1">{designs.map((item) => <Button key={item.name} type="button" size="sm" variant="outline" className="h-9" onClick={() => void openDesign(item.name)}>{item.name}</Button>)}</div> : note("No designs yet."))  : null}
            <div className="flex flex-col gap-2 rounded-md border p-2">
              <span className="text-xs font-medium">Live with Tara</span>
              {note(liveName ? `"${liveName}" is live: what you draw is saved as you go, and what Tara draws appears here at once.` : "Tara sees this picture and draws on it live, here.")}
              <Textarea rows={2} maxLength={500} value={asking} onChange={(event) => setAsking(event.target.value)} placeholder="e.g. add a star in the top-right corner" aria-label="Ask Tara to draw on this picture" />
              <Button type="button" variant="outline" className="h-10" disabled={!asking.trim() || designBusy} onClick={() => void askTara()}><Sparkles aria-hidden="true" />Show Tara and ask</Button>
            </div>
            {designNote ? note(designNote) : note("Saves the shapes (not the photo) as a design Tara can read and change. Free; nothing is charged.")}
          </div>
        </>;
      }
      case "extend":
        return <>
          {note("Drag the edges outward, or pick a shape. The new space is empty until you fill it.")}
          <div className="flex flex-wrap gap-1" role="group" aria-label="Extend to a shape">
            {[["1:1", 1], ["16:9", 16 / 9], ["9:16", 9 / 16], ["4:3", 4 / 3], ["3:4", 3 / 4]].map(([label, value]) => chip(label as string, false, () => {
              const s = sidesFor(doc.width, doc.height, value as number);
              setExt(round(grown({ x: -s.left, y: -s.up, width: doc.width + s.left + s.right, height: doc.height + s.up + s.down }, doc)));
            }))}
          </div>
          <p className="text-xs tabular-nums text-muted-foreground">Adds left {sides.left}, right {sides.right}, top {sides.up}, bottom {sides.down} px.</p>
          {colour("Fill colour", fill, setFill)}
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="accent" className="h-10" disabled={!grew} onClick={() => applyExtend(false)}>Extend, empty</Button>
            <Button type="button" variant="outline" className="h-10" disabled={!grew} onClick={() => applyExtend(true)}>Extend, filled</Button>
          </div>
          <Textarea rows={2} maxLength={2000} value={prompt} onChange={(event) => setPrompt(event.target.value)} placeholder="Or say what should fill the new space" aria-label="What fills the new space" />
          <Button type="button" variant="outline" className="h-10" disabled={!grew || busy !== null || sides.left > 2000 || sides.right > 2000 || sides.up > 2000 || sides.down > 2000} onClick={() => void extendWithAi()}>
            <Sparkles aria-hidden="true" />{busy === "ai" ? "Working…" : "Fill with AI"}
          </Button>
          {note("Fill with AI uses your credit. The rest is free.")}
        </>;
      case "shrink": {
        const small = (scale: number) => commit(scaled(mergeShapes(), scale));
        const fits = scaleFor(doc.width, doc.height, 1_000_000);
        return <>
          {note(`Now ${doc.width} × ${doc.height} px (${(doc.width * doc.height / 1_000_000).toFixed(1)} megapixels). Free, in your browser.`)}
          <div className="flex flex-wrap gap-1" role="group" aria-label="Shrink to">
            {[0.75, 0.5, 0.25].map((scale) => <Button key={scale} type="button" size="sm" variant="outline" className="h-9" disabled={Math.min(doc.width, doc.height) * scale < 1} onClick={() => small(scale)}>{Math.round(scale * 100)}%</Button>)}
            <Button type="button" size="sm" variant="outline" className="h-9" disabled={fits >= 1} onClick={() => small(fits)}>Fit Upscale (1 MP)</Button>
          </div>
          {note(fits >= 1 ? "This picture is small enough for Upscale." : `Upscale takes about 1 megapixel at most. Fit Upscale makes this ${Math.round(doc.width * fits)} × ${Math.round(doc.height * fits)} px.`)}
          {note("Shapes and picture layers are painted into the picture first. Shrinking loses detail; Undo brings it back.")}
        </>;
      }
      case "adjust":
        return <>
          <div className="flex flex-col gap-1">
            <span className="text-xs font-medium">Change</span>
            <div className="flex flex-wrap gap-1">
              {chip(selection ? "Selected area" : "Whole picture", !picId, () => setPicId(null))}
              {pics.map((item) => chip(`Picture: ${item.label.slice(0, 14)}`, picId === item.id, () => setPicId(item.id)))}
            </div>
            {note(picId ? "Only that picture layer changes." : selection ? `Only the ${selection.width} × ${selection.height} px you selected changes. Drag again to choose another area.` : "Drag a box on the picture to change only that part, or pick a picture layer.")}
            {selection && !picId ? <Button type="button" size="sm" variant="outline" className="h-9 w-fit" onClick={() => setSelection(null)}>Deselect</Button> : null}
          </div>
          {filters() ? <>
            {slider("Brightness", adjust.brightness, -100, 100, (v) => setAdjust({ ...adjust, brightness: v }))}
            {slider("Contrast", adjust.contrast, -100, 100, (v) => setAdjust({ ...adjust, contrast: v }))}
            {slider("Saturation", adjust.saturation, -100, 100, (v) => setAdjust({ ...adjust, saturation: v }))}
            {slider("Hue", adjust.hue, -180, 180, (v) => setAdjust({ ...adjust, hue: v }), `${adjust.hue}°`)}
            {slider("Blur", adjust.blur, 0, 20, (v) => setAdjust({ ...adjust, blur: v }), `${adjust.blur} px`)}
            <div className="flex flex-wrap gap-1">
              {chip("Black and white", adjust.grayscale === 100, () => setAdjust({ ...adjust, grayscale: adjust.grayscale ? 0 : 100 }))}
              {chip("Sepia", adjust.sepia === 100, () => setAdjust({ ...adjust, sepia: adjust.sepia ? 0 : 100 }))}
            </div>
          </> : note("This browser cannot preview colour changes. Turn, flip and sharpen still work.")}
          {slider("Sharpen", sharp, 0, 100, setSharp, `${sharp}%`)}
          <div className="flex gap-2">
            <Button type="button" variant="accent" className="h-10" disabled={!changed(adjust) && !sharp} onClick={applyAdjust}><Check aria-hidden="true" />Apply</Button>
            <Button type="button" variant="outline" className="h-10" disabled={!changed(adjust) && !sharp} onClick={() => { setAdjust(NEUTRAL); setSharp(0); }}>Reset</Button>
          </div>
          <div className="flex flex-wrap gap-1" role="group" aria-label="Turn and flip">
            <Button type="button" size="icon" variant="outline" className="size-10" aria-label="Turn left" onClick={() => commit(rotated(doc, 3))}><RotateCcw aria-hidden="true" /></Button>
            <Button type="button" size="icon" variant="outline" className="size-10" aria-label="Turn right" onClick={() => commit(rotated(doc, 1))}><RotateCw aria-hidden="true" /></Button>
            <Button type="button" size="icon" variant="outline" className="size-10" aria-label="Flip left to right" onClick={() => commit(flipped(doc, "x"))}><FlipHorizontal2 aria-hidden="true" /></Button>
            <Button type="button" size="icon" variant="outline" className="size-10" aria-label="Flip top to bottom" onClick={() => commit(flipped(doc, "y"))}><FlipVertical2 aria-hidden="true" /></Button>
          </div>
        </>;
      case "ai":
        return <>
          <div className="flex flex-wrap gap-1" role="radiogroup" aria-label="AI tool">
            {AI.map((item) => <Button key={item.id} type="button" size="sm" variant={item.id === ai ? "accent" : "outline"} role="radio" aria-checked={item.id === ai} className="h-9" onClick={() => setAi(item.id)}>{item.label}</Button>)}
          </div>
          {note(spec.hint)}
          {spec.mask ? <>
            {slider("Pencil size", brush.size, 4, 300, (size) => setBrush({ ...brush, size }), `${brush.size} px`)}
            <Button type="button" size="sm" variant="ghost" className="h-9 self-start" disabled={!painted} onClick={unpaint}><Eraser aria-hidden="true" />Clear painting</Button>
          </> : null}
          {spec.find ? <Input value={find} maxLength={200} onChange={(event) => setFind(event.target.value)} placeholder={spec.find} aria-label={spec.find} className="h-10" /> : null}
          {spec.prompt ? <Textarea rows={2} maxLength={2000} value={prompt} onChange={(event) => setPrompt(event.target.value)} placeholder="Say it in a sentence" aria-label="What to do" /> : null}
          <Button type="button" variant="accent" className="h-10" disabled={!aiReady} onClick={() => void runAi()}><Sparkles aria-hidden="true" />{busy === "ai" ? "Working…" : `Apply: ${spec.label}`}</Button>
          {note("Uses your credit each time. Everything else in this editor is free.")}
        </>;
    }
  })();

  const cursor = mode === "hand" ? "grab" : mode === "shapes" ? (shapeTool === "pick" ? "default" : "crosshair") : BRUSH_MODES.includes(mode) || (mode === "ai" && spec.mask) ? "none" : mode === "text" ? "text" : "crosshair";
  const percent = Math.round(view.zoom * 100);

  return <section
    ref={root}
    tabIndex={-1}
    aria-label="Images"
    onKeyDown={key}
    onKeyUp={(event) => { if (event.key === " ") space.current = false; }}
    className="@container flex min-h-0 flex-1 flex-col outline-none"
  >
    <AppBar slot={bar} crumbs={[{ label: "Images" }]} menu={[
      { label: "Start from another picture…", icon: ImagePlus, onSelect: onOpen },
      { label: "Download as PNG", icon: Download, onSelect: () => void download() },
      { label: "Close and start a new picture", icon: Undo2, onSelect: onExit, separated: true },
    ]} />
    <div className="flex min-h-0 flex-1 flex-col @2xl:flex-row">
      <div className="flex shrink-0 gap-1 overflow-x-auto border-b p-1 @2xl:flex-col @2xl:overflow-y-auto @2xl:overflow-x-visible @2xl:border-r @2xl:border-b-0" role="toolbar" aria-label="Tools" aria-orientation="horizontal">
        {TOOL_LIST.map((tool) => (
          <Button key={tool.id} type="button" size="icon" variant={tool.id === mode ? "accent" : "ghost"} aria-pressed={tool.id === mode} aria-label={`${tool.label} (${tool.key})`} title={`${tool.label} (${tool.key})`} className="size-10 shrink-0" onClick={() => choose(tool.id)}>
            <tool.icon aria-hidden="true" />
          </Button>
        ))}
      </div>
      <div ref={box} className="relative min-h-[16rem] min-w-0 flex-1 bg-muted/60">
        <canvas
          ref={area}
          aria-label="Picture"
          className="absolute inset-0 size-full touch-none select-none"
          style={{ cursor }}
          onPointerDown={down}
          onPointerMove={dragMove}
          onPointerUp={up}
          onPointerCancel={up}
          onPointerLeave={() => { hover.current = null; schedule(); }}
        />
        <div className="pointer-events-none absolute inset-x-1 top-1 flex items-start justify-between">
          <div className="pointer-events-auto flex gap-1 rounded-lg border bg-background/90 p-0.5 shadow-sm backdrop-blur">
            <Button type="button" size="icon" variant="ghost" className="size-10" aria-label="Undo (Ctrl+Z)" disabled={!canUndo || busy !== null} onClick={() => void travel(-1)}><Undo2 aria-hidden="true" /></Button>
            <Button type="button" size="icon" variant="ghost" className="size-10" aria-label="Redo (Ctrl+Y)" disabled={!canRedo || busy !== null} onClick={() => void travel(1)}><Redo2 aria-hidden="true" /></Button>
            <Button type="button" size="sm" variant="ghost" className="h-10 gap-1 px-2" aria-label="Close this and start a new picture" title="Close this and start a new picture" onClick={async () => { if (await confirmAction({ title: "Start a new picture?", description: "This picture closes. Anything not saved is lost.", confirm: "Start new", destructive: true })) onExit(); }}><Plus aria-hidden="true" />New</Button>
          </div>
          {selection ? <span className="pointer-events-auto flex items-center gap-1 rounded-md border bg-background/90 py-0.5 pl-2 pr-0.5 text-xs tabular-nums shadow-sm backdrop-blur">
            Selection {selection.width} × {selection.height}
            <button type="button" className="grid size-8 place-items-center rounded hover:bg-muted" aria-label="Clear selection" onClick={() => setSelection(null)}>✕</button>
          </span> : null}
          <span className="rounded-md border bg-background/90 px-2 py-1 text-xs tabular-nums text-muted-foreground shadow-sm backdrop-blur">{doc.width} × {doc.height}</span>
        </div>
        <div className="pointer-events-auto absolute bottom-1 left-1 flex items-center gap-0.5 rounded-lg border bg-background/90 p-0.5 shadow-sm backdrop-blur">
          <Button type="button" size="icon" variant="ghost" className="size-10" aria-label="Zoom out" onClick={() => nudge(0.8)}><Minus aria-hidden="true" /></Button>
          <button type="button" className="h-10 min-w-12 rounded-md px-1 text-xs tabular-nums hover:bg-muted" aria-label="Zoom to 100 percent" onClick={() => { moved.current = true; setView((v) => zoomAt(v, { x: area2().width / 2, y: area2().height / 2 }, clampZoom(1))); }}>{percent}%</button>
          <Button type="button" size="icon" variant="ghost" className="size-10" aria-label="Zoom in" onClick={() => nudge(1.25)}><Plus aria-hidden="true" /></Button>
          <Button type="button" size="icon" variant="ghost" className="size-10" aria-label="Fit to window (0)" onClick={() => { moved.current = false; fit(doc); }}><Maximize2 aria-hidden="true" /></Button>
        </div>
        {busy === "ai" ? <div className="absolute inset-0 grid place-items-center bg-background/50 text-sm backdrop-blur-[1px]" role="status">Working on it…</div> : null}
      </div>
      <ScrollArea className="max-h-[42%] shrink-0 border-t @2xl:max-h-none @2xl:w-72 @2xl:border-t-0 @2xl:border-l">
        <div className="flex flex-col gap-3 p-3">
          <h2 className="text-sm font-medium">{TOOL_LIST.find((tool) => tool.id === mode)!.label}</h2>
          {panel}
          {problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : null}
          <div className="mt-1 flex flex-col gap-2 border-t pt-3">
            {saved
              ? <p className="flex items-center gap-1 text-sm"><Check className="size-4 shrink-0" aria-hidden="true" />Saved to {saved.space} as {saved.saved}.</p>
              : <div className="flex flex-wrap items-center gap-2">
                <Button type="button" variant="outline" className="h-10" disabled={busy !== null} onClick={() => void save()}>{busy === "keep" ? "Saving…" : "Save to my Spaces"}</Button>
                <Button type="button" variant="ghost" size="icon" className="size-10" aria-label="Download as PNG" onClick={() => void download()}><Download aria-hidden="true" /></Button>
              </div>}
            <span className="text-xs text-muted-foreground">{edits > 0 && !saved ? `${edits} change${edits > 1 ? "s" : ""}, not saved yet.` : saved ? "" : "Not saved yet."}</span>
          </div>
        </div>
      </ScrollArea>
    </div>
  </section>;
}

/** Extra pixels on each side for a box around the picture (a box inside it adds nothing). */
function sidesOf(box: Box | null, doc: { width: number; height: number }) {
  if (!box) return { left: 0, right: 0, up: 0, down: 0 };
  return {
    left: Math.max(0, Math.round(-box.x)),
    up: Math.max(0, Math.round(-box.y)),
    right: Math.max(0, Math.round(box.x + box.width - doc.width)),
    down: Math.max(0, Math.round(box.y + box.height - doc.height)),
  };
}

/** A box that always holds the whole picture and is no bigger than the editor allows. */
function grown(box: Box, doc: { width: number; height: number }): Box {
  const left = Math.max(0, -box.x);
  const up = Math.max(0, -box.y);
  const right = Math.max(0, box.x + box.width - doc.width);
  const down = Math.max(0, box.y + box.height - doc.height);
  const room = LARGEST - doc.width;
  const roomY = LARGEST - doc.height;
  const l = Math.min(left, Math.max(0, room - Math.min(right, room)));
  const r = Math.min(right, Math.max(0, room - l));
  const u = Math.min(up, Math.max(0, roomY - Math.min(down, roomY)));
  const d = Math.min(down, Math.max(0, roomY - u));
  return { x: -l, y: -u, width: doc.width + l + r, height: doc.height + u + d };
}
