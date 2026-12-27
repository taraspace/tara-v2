"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import {
  ArrowDown, ArrowUp, BoxSelect, Brush, Check, Circle, Crop, Ellipsis, Download, Eraser, Expand, FlipHorizontal2, FlipVertical2, FolderOpen, Hand, ImagePlus, Maximize2, Minimize2, Minus, MousePointer2, Plus,
  PenTool, Redo2, RotateCcw, RotateCw, Save, SlidersHorizontal, Sparkles, Square, Trash2, Type, Undo2, X,
} from "lucide-react";

import { confirmAction } from "@/components/confirm-host";
import { AppBar } from "@/components/panel/app-bar";
import { usePanelStore } from "@/stores/panel-store";
import { Button } from "@tara/ui/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@tara/ui/ui/dropdown-menu";
import { Input } from "@tara/ui/ui/input";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { Textarea } from "@tara/ui/ui/textarea";
import { errorText } from "@/lib/api";
import { dataBlob, toPicture as chatPicture, type Picture } from "@/lib/pictures";
import {
  base64Of, blobOf, canvasFromBlob, canvasFromFile, downloadBlob, exportBlob, fileNameOf, keepBlob, boxOfRatio, canvasFromBase64, canvasOf, clampZoom, cleared, context, cropped, dragHandle, extended, filled,
  fitView, flipped, fontOf, pngBlob, shapedLike, within, forScreen, HANDLES, handleAt, History, inside, kept as keptBox, LARGEST, letterBox, readableOn, lettered, normalised, RATIOS,
  rotated, scaled, scaleFor, sidesFor, Stroke, toPicture, zoomAt, FONTS, withSteps, plainColour, pdfOf,
  type Box, type ExportFormat, type Handle, type Lettering, type Pt, type View,
} from "@/lib/images/editor";
import { changed, describeSteps, doneHere, lookSteps, NEUTRAL, type Look } from "@/lib/images/look";
import { AssetsPanel } from "@/components/panel/image-assets";
import { LookPanel, Slide, Swatch } from "@/components/panel/image-look";
import { imagesClient, type EditInput, type Kept, type PenStep, type Tool } from "@/lib/images/client";
import { photoBox, placedIn, targetOf, type AiAsk, type Target } from "@/lib/images/target";
import { useUnsavedWarning } from "@/lib/use-unsaved-warning";
import { asPaint, boundsOf, boxOf, designChanges, designClient, knownOf, mergeShapes as mergeBoth, wantsArt, watchDesign, type Opened, hit, MAX_SHAPES, NAME, newShape, paint, shiftPath, type DesignFile, type Kind, type Shape } from "@/lib/images/design";

/** Told to Tara with the picture: which tool does what to it. */
const HOW =
  "To change the picture itself (light, contrast, shadows, colour, one colour range, black and white, sharpen, blur, crop, turn, resize) use adjust_picture with exact steps. " +
  "To draw, add, move or restyle something on top, use edit_design (put-shape, put-path, put-text for new things; set, move, place, rotate, order, delete by id for what is there; read_design gives the ids). " +
  "For what needs imagination (cut out a background, remove, replace, recolour or add a thing, extend) call edit_image yourself: with design and picture for a picture in the design, with neither for the picture itself or the picture layer I have selected; only that picture changes. " +
  "For a new picture call generate_image with the design and a box. Run them yourself: never ask me to press or paint anything. " +
  "Never use a sandbox for this. I and anyone watching see each change live, so work in small visible steps.";

/** Steps that change the frame or lie over everything, so the layers go into the picture first. */
const WHOLE = new Set<PenStep["op"]>(["crop", "rotate", "flip", "resize", "round", "opacity", "text"]);

type Mode = "move" | "hand" | "brush" | "eraser" | "select" | "crop" | "text" | "shapes" | "extend" | "shrink" | "adjust" | "ai";
type ShapeTool = Kind;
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
  { id: "move", label: "Move", icon: MousePointer2, key: "V" },
  { id: "hand", label: "Hand", icon: Hand, key: "H" },
  { id: "brush", label: "Brush", icon: Brush, key: "B" },
  { id: "eraser", label: "Eraser", icon: Eraser, key: "E" },
  { id: "select", label: "Area", icon: BoxSelect, key: "M" },
  { id: "crop", label: "Crop", icon: Crop, key: "C" },
  { id: "text", label: "Text", icon: Type, key: "T" },
  { id: "shapes", label: "Shapes", icon: PenTool, key: "U" },
  { id: "extend", label: "Extend", icon: Expand, key: "X" },
  { id: "shrink", label: "Resize", icon: Minimize2, key: "R" },
  { id: "adjust", label: "Adjust", icon: SlidersHorizontal, key: "A" },
  { id: "ai", label: "AI tools", icon: Sparkles, key: "I" },
];

/** On a small screen these wait under More, so the bar holds what is used most. */
const LESS_USED: Mode[] = ["hand", "eraser", "select", "extend", "shrink", "ai"];
/** One button in the tools: an icon over its name, on every screen. */
const TOOL = "h-12 min-w-0 flex-1 flex-col gap-0.5 rounded-md px-0.5 text-[11px] font-normal @2xl:min-w-14 @2xl:px-1";
/** One tap for the usual brush colours; the round well beside them takes any other. */
const PAINTS = [["White", "#ffffff"], ["Black", "#111111"], ["Red", "#e5484d"], ["Orange", "#ff9f43"], ["Yellow", "#ffd93d"], ["Green", "#46c98b"], ["Blue", "#4d9fff"], ["Pink", "#ff8fc7"]] as const;

const BRUSH_MODES: Mode[] = ["brush", "eraser"];
const ACCENT = "#0a84ff";

/** A generated picture laid above the photo: an editor layer only (a .pen cannot hold a photo). */
type Pic = { id: string; canvas: HTMLCanvasElement; x: number; y: number; width: number; height: number; visible: boolean; label: string;
  /** Placed text keeps its words, and where its first line starts inside the layer, so it can be changed later. */
  text?: { lettering: Lettering; dx: number; dy: number } };

/** What lies above the picture in one undo step, and which picture the live design then belonged to. */
type Layers = { shapes: Shape[]; pics: Pic[]; era: number };
/** A live design left behind (its picture was flattened or changed size), as it was, so undo can take it up again. */
type Parked = { name: string; onServer: Map<string, Shape>; known: number; ground: string };
/** The red shown over the area painted for AI: small, as it is only for show, but drawn on in picture pixels. */
function tintFor(doc: HTMLCanvasElement) {
  const part = Math.min(1, 1400 / Math.max(doc.width, doc.height));
  const canvas = canvasOf(doc.width * part, doc.height * part);
  context(canvas).scale(canvas.width / doc.width, canvas.height / doc.height);
  return canvas;
}
/** Pictures that are only a saved design's own background. */
const grounds = new WeakSet<HTMLCanvasElement>();
const NONE: { shapes: Shape[]; pics: Pic[] } = { shapes: [], pics: [] };
/** Upscale takes about one megapixel: a larger picture is made to fit first. */
const fitted = (canvas: HTMLCanvasElement) => {
  const scale = scaleFor(canvas.width, canvas.height, 1_000_000);
  return scale < 1 ? scaled(canvas, scale) : canvas;
};
type Drag =
  | { kind: "pic-move"; id: string; last: Pt }
  | { kind: "pic-size"; id: string; handle: Handle }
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
export function ImageEditor({ bar, start, request, opening, running, tuning, onOpen, onExit, onUnsaved }: {
  bar: HTMLElement | null;
  start: HTMLCanvasElement;
  /** Tara (or a link) opened an AI tool with words filled in. */
  request: { tool: Tool; text: string; n: number } | null;
  /** Tara drew in this design: open it and keep it live. */
  opening?: { name: string; n: number } | null;
  /** Tara runs an AI tool on the picture that is open or chosen (`edit_image`). */
  running?: { ask: AiAsk; n: number } | null;
  /** Tara turned the Adjust dials (`adjust_picture`). */
  tuning?: { steps: PenStep[]; n: number } | null;
  onOpen: () => void;
  onExit: () => void;
  /** Told when there is work that would be lost if this editor closed. */
  onUnsaved: (unsaved: boolean) => void;
}) {
  const [doc, setDoc] = useState(start);
  const [mode, setMode] = useState<Mode>("move");
  /** Little room: the picture gets nearly all of it, and a tool's options show only while that tool is chosen. */
  const [small, setSmall] = useState(false);
  /** On a small screen: the line to ask Tara has taken the place of the tools. */
  const [talking, setTalking] = useState(false);
  /** On a small screen: the brush's softness and opacity are out. */
  const [fine, setFine] = useState(false);
  /** The zoom at which the whole picture fits, to tell when the person has zoomed. */
  const [fitZoom, setFitZoom] = useState(1);
  const [view, setView] = useState<View>({ zoom: 1, x: 0, y: 0 });
  const [brush, setBrush] = useState({ size: Math.max(6, Math.round(Math.max(start.width, start.height) / 60)), softness: 0.3, opacity: 1, color: "#e5484d" });
  const [selection, setSelection] = useState<Box | null>(null);
  const [crop, setCrop] = useState<Box | null>(null);
  const [ratio, setRatio] = useState<number | null>(null);
  const [ext, setExt] = useState<Box | null>(null);
  const [lettering, setLettering] = useState<Lettering>({ text: "Text", size: Math.max(24, Math.round(start.width / 18)), color: "#ffffff", bold: true, italic: false, font: FONTS[0] });
  const [textAt, setTextAt] = useState<Pt | null>(null);
  /** Until the person picks a text colour, a tap picks one that shows on what is underneath. */
  const [colourPicked, setColourPicked] = useState(false);
  /** The placed text being changed: hidden while its new words are on the picture. */
  const [textId, setTextId] = useState<string | null>(null);
  const [tab, setTab] = useState<"style" | "layers" | "tara">("style");
  /** The AI tool takes all of it, painted into one picture, in place of the one chosen. */
  const [everything, setEverything] = useState(false);
  const [adjust, setAdjust] = useState<Look>(NEUTRAL);
  /** What Tara just did here, shown over the picture for whoever is watching. */
  const [did, setDid] = useState<{ text: string; n: number } | null>(null);
  const [ai, setAi] = useState<Tool>("prompt");
  const [prompt, setPrompt] = useState("");
  const [find, setFind] = useState("");
  const [painted, setPainted] = useState(false);
  const [fill, setFill] = useState("#ffffff");
  const [busy, setBusy] = useState<"ai" | "keep" | "export" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [savedAs, setSavedAs] = useState<{ kept: Kept; shapes: Shape[]; pics: Pic[]; pending: string; jpeg: boolean } | null>(null);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const [edits, setEdits] = useState(0);
  /** Goes up when the picture is to be added to the person's brand: the panel opens its form. */
  const [brandAsked, setBrandAsked] = useState(0);
  const [shapes, setShapes] = useState<Shape[]>([]);
  const [pics, setPics] = useState<Pic[]>([]);
  const sentLayers = useRef<{ shapes: Shape[]; pics: Pic[]; pending: string } | null>(null);
  const [selId, setSelId] = useState<string | null>(null);
  const [picId, setPicId] = useState<string | null>(null);
  const [shapeTool, setShapeTool] = useState<ShapeTool>("path");
  const [penId, setPenId] = useState<string | null>(null);
  /** The saved design being kept in step with the server (Tara's drawing shows here, this editor's writes go there). */
  const say = usePanelStore((state) => state.say);
  const attach = usePanelStore((state) => state.attach);
  const [liveName, setLiveName] = useState<string | null>(null);
  /** Work that shows on the picture but is not applied yet, as text to compare; empty when there is none. Save and Export include it. */
  const pending = mode === "adjust" && changed(adjust) ? JSON.stringify([adjust, selection, picId])
    : mode === "text" && textAt && lettering.text.trim() ? JSON.stringify([lettering, textAt])
    : mode === "crop" && crop && (crop.x !== 0 || crop.y !== 0 || crop.width !== doc.width || crop.height !== doc.height) ? JSON.stringify(crop)
    : mode === "extend" && ext && (ext.x !== 0 || ext.y !== 0 || ext.width !== doc.width || ext.height !== doc.height) ? JSON.stringify(ext)
    : "";
  // "Saved" holds only while the layers are the ones that were saved; a change to the picture itself clears it in `commit` and `travel`.
  const saved = savedAs && savedAs.shapes === shapes && savedAs.pics === pics && savedAs.pending === pending ? savedAs.kept : null;
  // A live design is already kept: its shapes, and the background it came with. Painting on that makes another picture.
  const unsaved = !saved && ((edits > 0 && !(liveName && grounds.has(doc))) || pics.length > 0 || (shapes.length > 0 && !liveName) || pending !== "");
  useUnsavedWarning(unsaved, "images");
  useEffect(() => { onUnsaved(unsaved); }, [unsaved, onUnsaved]);
  const [asking, setAsking] = useState("");
  const dirty = useRef(false);
  const pulls = useRef(0);
  const lookCache = useRef<{ from: HTMLCanvasElement; key: string; canvas: HTMLCanvasElement } | null>(null);
  const [ink, setInk] = useState({ fill: "#e5484d", stroke: "#111111", strokeWidth: 4, fontSize: Math.max(24, Math.round(start.width / 20)) });
  const [designName, setDesignName] = useState("");
  const [designs, setDesigns] = useState<DesignFile[] | null>(null);
  const [designNote, setDesignNote] = useState<string | null>(null);
  const [designBusy, setDesignBusy] = useState(false);

  const area = useRef<HTMLCanvasElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLElement>(null);
  const history = useRef(new History<Layers>());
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
  /** The shapes the server has for the live design, as last read or written. */
  const onServer = useRef(new Map<string, Shape>());
  /** Which picture the live design belongs to: goes up when another design is opened or the picture changes size. */
  const era = useRef(0);
  const eras = useRef(0);
  const making = useRef<Promise<string> | null>(null);
  const openedName = useRef<string | null>(null);
  /** The newest revision of the design seen here, and its background. */
  const known = useRef(0);
  const ground = useRef("#ffffff");
  const parked = useRef(new Map<number, Parked>());
  const saving = useRef<Promise<void>>(Promise.resolve());
  const [retry, setRetry] = useState(0);
  const once = useRef(crypto.randomUUID());
  const spec = AI.find((item) => item.id === ai)!;
  /** The picture under the layers is one plain colour, as a design's background is. */
  const plainBase = useMemo(() => mode === "ai" && plainColour(doc) !== null, [mode, doc]);

  /** What the pointer handlers and the drawing read; refreshed after every render so they never see stale state. */
  const live = useRef({ doc, mode, view, brush, selection, crop, ratio, ext, lettering, textAt, textId, adjust, ai: spec, painted, shapes, pics, selId, picId, shapeTool, ink, penId, inked: false });
  const draw = useRef<() => void>(() => undefined);
  const schedule = () => {
    if (frame.current) return;
    frame.current = requestAnimationFrame(() => { frame.current = 0; draw.current(); });
  };
  useLayoutEffect(() => {
    live.current = { doc, mode, view, brush, selection, crop, ratio, ext, lettering, textAt, textId, adjust, ai: spec, painted, shapes, pics, selId, picId, shapeTool, ink, penId, inked: shapes.length > 0 || pics.length > 0 };
    schedule();
  });

  const area2 = () => { const el = area.current; return el ? { width: el.clientWidth, height: el.clientHeight } : { width: 1, height: 1 }; };
  const fit = useCallback((picture: HTMLCanvasElement) => {
    const next = fitView(picture, area2());
    setView(next);
    setFitZoom(next.zoom);
  }, []);

  // The same width at which the `@2xl` classes below change the layout.
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const measure = () => {
      if (!el.clientWidth) return; // Hidden behind another app.
      const now = el.clientWidth < 42 * parseFloat(getComputedStyle(document.documentElement).fontSize);
      setSmall(now);
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  // The first history step is the picture as it was opened.
  useEffect(() => {
    const entries = history.current;
    if (entries.length === 0) entries.push(start, { shapes: live.current.shapes, pics: live.current.pics, era: era.current });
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
    tint.current = tintFor(doc);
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
    if ((mode !== "text" || !textAt) && textId) setTextId(null);
    if (mode !== "adjust" && changed(adjust)) setAdjust(NEUTRAL);
  }, [mode, doc, crop, ext, textAt, textId, adjust]);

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
    // Drawn from a copy near the size on screen: a 4096 px picture is 16 million pixels, too many for every frame.
    const near = zoom * dpr;
    let source = forScreen(L.doc, near);
    if (stroke.current) {
      const small = forScreen(L.doc, stroke.current.shown);
      if (preview.current?.width !== small.width || preview.current.height !== small.height) preview.current = canvasOf(small.width, small.height);
      const p = preview.current;
      const pc = context(p);
      pc.clearRect(0, 0, p.width, p.height);
      pc.drawImage(small, 0, 0);
      stroke.current.show(pc);
      source = p;
    }
    const picture = () => ctx.drawImage(source, 0, 0, L.doc.width, L.doc.height);
    const steps = L.mode === "adjust" ? lookSteps(L.adjust) : [];
    /** The picture with the sliders on it, worked out once for each size and setting on a copy no larger than it is shown. */
    const looked = (from: HTMLCanvasElement, scale: number) => {
      const key = JSON.stringify(steps);
      const small = forScreen(from, scale);
      const last = lookCache.current;
      if (last && last.from === small && last.key === key) return last.canvas;
      const shrink = Math.min(1, 1100 / Math.max(small.width, small.height));
      const copy = shrink < 1 ? scaled(small, shrink) : small;
      const canvas = withSteps(copy, steps, copy.width / from.width);
      lookCache.current = { from: small, key, canvas };
      return canvas;
    };
    const whole = steps.length > 0 && !L.picId;
    if (!whole || L.selection) picture();
    if (whole) {
      ctx.save();
      if (L.selection) {
        // Only the selected part shows the change, as in Photoshop.
        ctx.beginPath();
        ctx.rect(L.selection.x, L.selection.y, L.selection.width, L.selection.height);
        ctx.clip();
      }
      ctx.drawImage(looked(L.doc, near), 0, 0, L.doc.width, L.doc.height);
      ctx.restore();
    }
    // Shapes are cut at the picture's edge: what lies outside the frame is not part of the picture and is not drawn.
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, L.doc.width, L.doc.height);
    ctx.clip();
    for (const pic of L.pics) {
      if (!pic.visible || pic.id === L.textId) continue;
      const onScreen = (near * pic.width) / pic.canvas.width;
      ctx.drawImage(steps.length && L.picId === pic.id ? looked(pic.canvas, onScreen) : forScreen(pic.canvas, onScreen), pic.x, pic.y, pic.width, pic.height);
    }
    for (const shape of L.shapes) paint(ctx, shape);
    ctx.restore();

    if (L.mode === "ai" && L.ai.mask && tint.current) {
      ctx.globalAlpha = 0.55;
      ctx.drawImage(tint.current, 0, 0, L.doc.width, L.doc.height);
      ctx.globalAlpha = 1;
    }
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
    const chosenPic = L.mode === "move" || L.mode === "ai" ? L.pics.find((pic) => pic.id === L.picId && pic.visible) : undefined;
    if (chosenPic) { outline(chosenPic, L.mode === "ai"); if (L.mode === "move") handles(chosenPic); }
    if (L.mode === "ai") {
      const photo = L.shapes.find((item) => item.id === L.selId && item.photo);
      if (photo) outline(boundsOf(photo));
    }
    if (L.selection) outline(L.selection);
    const chosen = L.mode === "shapes" || L.mode === "move" ? L.shapes.find((item) => item.id === L.selId) : undefined;
    if (chosen) {
      if (chosen.kind === "line") {
        for (const [px0, py0] of [[chosen.x, chosen.y], [chosen.x + chosen.width, chosen.y + chosen.height]] as const) {
          ctx.fillStyle = "#fff"; ctx.strokeStyle = ACCENT; ctx.lineWidth = px * 1.5;
          ctx.fillRect(px0 - 5 * px, py0 - 5 * px, 10 * px, 10 * px);
          ctx.strokeRect(px0 - 5 * px, py0 - 5 * px, 10 * px, 10 * px);
        }
      } else if (chosen.kind === "text" || chosen.rotate) {
        const box = boxOf(ctx, chosen), cx = box.x + box.width / 2, cy = box.y + box.height / 2;
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate((chosen.rotate * Math.PI) / 180);
        ctx.translate(-cx, -cy);
        outline(box, false);
        ctx.restore();
      } else if (chosen.kind === "path" && chosen.path) {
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

  const refresh = () => {
    setCanUndo(history.current.canUndo);
    setCanRedo(history.current.canRedo);
    setEdits(history.current.steps);
  };
  /** Records a change of the layers as one undo step, if there is one. */
  const settle = () => {
    const { shapes: s, pics: p } = live.current;
    const top = history.current.layers;
    if (!top || (top.shapes === s && top.pics === p)) return;
    history.current.layer({ shapes: s, pics: p, era: era.current });
    refresh();
  };
  /** Stops keeping a design in step: it belongs to another picture. The file stays as it is. */
  const detach = () => {
    if (openedName.current) parked.current.set(era.current, { name: openedName.current, onServer: onServer.current, known: known.current, ground: ground.current });
    openedName.current = null;
    onServer.current = new Map();
    dirty.current = false;
    making.current = null;
    setLiveName(null);
  };
  /** Undo came back to a picture whose design was let go: keeps it in step again. */
  const attachAgain = () => {
    const last = parked.current.get(era.current);
    if (!last) return;
    openedName.current = last.name;
    onServer.current = last.onServer;
    known.current = last.known;
    ground.current = last.ground;
    setDesignName(last.name);
    setLiveName(last.name);
    pull(last.name);
  };
  const above = (list: { shapes: Shape[]; pics: Pic[] }) => { setShapes(list.shapes); setPics(list.pics); };
  /** Make `next` the picture, with `layers` above it (those there now if left out): one undo step. A new size refits the view. */
  const commit = (next: HTMLCanvasElement, layers: { shapes: Shape[]; pics: Pic[] } = { shapes: live.current.shapes, pics: live.current.pics }) => {
    const old = live.current.doc;
    settle();
    const resized = next.width !== old.width || next.height !== old.height;
    if (resized) refit.current = true;
    // The design has the old size, or its objects were just painted into the picture. Kept in step, the saved design would
    // lose them all: it is let go as it is, and undo takes it up again.
    if (resized || (openedName.current && live.current.shapes.length > 0 && layers.shapes.length === 0)) {
      detach();
      era.current = ++eras.current;
    }
    moved.current = moved.current && !refit.current;
    setDoc(next);
    above(layers);
    setSelection(null);
    setCrop(null);
    setExt(null);
    setTextAt(null);
    setAdjust(NEUTRAL);
    setSavedAs(null);
    setProblem(null);
    once.current = crypto.randomUUID();
    history.current.push(next, { ...layers, era: era.current });
    refresh();
  };
  const travel = async (by: -1 | 1) => {
    if (busy || drag.current) return;
    settle();
    const back = await history.current.move(by).catch(() => { setProblem("That step could not be read back."); return null; });
    if (!back) return;
    if (back.canvas) {
      if (back.canvas.width !== live.current.doc.width || back.canvas.height !== live.current.doc.height) refit.current = true;
      setDoc(back.canvas);
    }
    if (back.layers.era !== era.current) { detach(); era.current = back.layers.era; attachAgain(); }
    above(back.layers);
    setPenId(null);
    if (!back.layers.shapes.some((item) => item.id === live.current.selId)) setSelId(null);
    if (!back.layers.pics.some((item) => item.id === live.current.picId)) setPicId(null);
    setSelection(null);
    setCrop(null);
    setExt(null);
    setSavedAs(null);
    once.current = crypto.randomUUID();
    refresh();
  };
  const settled = useRef(settle);
  // eslint-disable-next-line react-hooks/refs
  settled.current = settle;
  // Layers change many times in one drag: the step is taken once they rest.
  useEffect(() => {
    let timer = 0;
    const step = () => {
      if (drag.current || live.current.penId) { timer = window.setTimeout(step, 300); return; }
      settled.current();
    };
    timer = window.setTimeout(step, 400);
    return () => window.clearTimeout(timer);
  }, [shapes, pics]);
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
  /** The picture with its layers painted in; the picture itself when there are none. */
  const flat = () => (shapes.length || pics.length ? merged() : doc);
  /** Paints the shapes and pictures into the picture: one undo step, and undo brings them back. */
  const mergeShapes = () => {
    if (!shapes.length && !pics.length) return;
    setSelId(null);
    setPicId(null);
    commit(merged(), NONE);
  };
  /** Pick a tool. Layers stay layers, unless the tool can only work on pixels that a layer covers. */
  const choose = (next: Mode) => {
    if (busy) return;
    if (penId) finishPen();
    if ((next === "eraser" && pics.length) || (next === "brush" && selection && (shapes.length || pics.length))) mergeShapes();
    if (mode === "text" && next !== "text" && pending) applyText();
    setMode(next);
  };
  const finishPen = () => {
    setShapes((list) => list.filter((item) => item.id !== penId || (item.path?.nodes.length ?? 0) >= 2));
    setPenId(null);
    setMode("move");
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
  const duplicate = () => {
    const from = shapes.find((item) => item.id === selId);
    if (!from || from.kind === "art") return;
    const by = Math.max(8, Math.round(doc.width / 50));
    const { id } = newShape(from.kind);
    addShape({ ...from, id, x: from.x + by, y: from.y + by, path: from.path && shiftPath(from.path, by, by), extra: false, art: null, photo: null });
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
  /** The picture that is nothing but the design's background, so a new background may replace it. A photo never is. */
  const blank = useRef<HTMLCanvasElement | null>(null);
  const groundPicture = (opened: Opened) => {
    const page = canvasOf(opened.width, opened.height);
    const c = context(page);
    if (opened.ground) c.drawImage(opened.ground, 0, 0, page.width, page.height);
    else { c.fillStyle = opened.background; c.fillRect(0, 0, page.width, page.height); }
    blank.current = page;
    grounds.add(page);
    ground.current = opened.background;
    return page;
  };
  const groundOf = (picture: HTMLCanvasElement) => (blank.current === picture ? ground.current : plainColour(picture));
  const reground = useRef<(opened: Opened) => void>(() => undefined);
  // eslint-disable-next-line react-hooks/refs
  reground.current = (opened) => {
    const now = live.current.doc;
    if (opened.background === ground.current || opened.width !== now.width || opened.height !== now.height) return;
    if (blank.current === now || plainColour(now) === ground.current) commit(groundPicture(opened));
  };
  const loadDesigns = async () => {
    setDesignBusy(true);
    setDesignNote(null);
    try {
      const found = await designClient.list();
      setDesigns(found.designs);
    } catch (failure) {
      setDesignNote(errorText(failure));
    } finally {
      setDesignBusy(false);
    }
  };
  const openDesign = async (name: string, ask = true) => {
    if (ask && unsaved && !(await confirmAction({ title: "Open this design?", description: "Your picture here is replaced (undo brings it back).", confirm: "Open design" }))) return;
    setDesignBusy(true);
    setDesignNote(null);
    try {
      const opened = await designClient.open(name);
      const page = groundPicture(opened);
      settle();
      detach();
      era.current = ++eras.current;
      commit(page, { shapes: opened.shapes, pics: [] });
      setSelId(null);
      setPicId(null);
      setMode("move");
      setDesignName(name);
      openedName.current = name;
      setLiveName(name);
      onServer.current = knownOf(opened.shapes);
      known.current = opened.revision;
    } catch (failure) {
      setDesignNote(errorText(failure));
    } finally {
      setDesignBusy(false);
    }
  };
  /** The design Tara draws in for this picture, made the first time she needs it. */
  const ensureDesign = (): Promise<string> => {
    if (openedName.current) return Promise.resolve(openedName.current);
    if (making.current) return making.current;
    const name = `photo-${crypto.randomUUID().slice(0, 8)}`;
    const { doc: picture, shapes: drawn } = live.current;
    const mine = era.current;
    const job = designClient.create(name, picture.width, picture.height, groundOf(picture) ?? "#ffffff", drawn).then(({ revision }) => {
      if (mine !== era.current) throw new Error("The picture changed while its design was being made. Try again.");
      openedName.current = name;
      onServer.current = knownOf(drawn);
      known.current = revision;
      ground.current = groundOf(picture) ?? "#ffffff";
      setDesignName(name);
      setLiveName(name);
      return name;
    }).finally(() => { if (making.current === job) making.current = null; });
    making.current = job;
    return job;
  };
  /** Sends Tara the picture as it is now and opens a design the size of it, so what she draws lands on the photo. */
  const askTara = async () => {
    const text = asking.trim();
    if (!text) return;
    setDesignBusy(true);
    setDesignNote(null);
    try {
      const name = await ensureDesign();
      const picture = await chatPicture(await blobOf(shapes.length || pics.length ? merged() : doc), "Picture in the editor");
      const bitmap = await createImageBitmap(await dataBlob(picture.url));
      const seen = bitmap.width;
      bitmap.close();
      if (!attach(picture)) { setDesignNote("Four pictures are already waiting in the message box; remove one first."); return; }
      const k = Math.round((doc.width / seen) * 1000) / 1000;
      say(
        `My picture is attached. It is open in my Images editor as the design "${name}", ${doc.width}×${doc.height} px, and the design holds only the shapes drawn on top of the picture. ` +
        `The attached copy is ${seen} px wide, so multiply positions you read from it by ${k} to get design pixels. ` +
        `${HOW} ${text}`,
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
  const heldNote = () => {
    const held = shapes.flatMap((item) => (item.photo ? [`"${item.photo.id}"`] : [])).slice(0, 20);
    const layer = pics.find((pic) => pic.id === picId && !pic.text);
    return `${held.length ? ` Its pictures, by id: ${held.join(", ")}.` : ""}${layer ? ` I have a picture layer selected ("${layer.label}"), which is only in the editor: edit_image without design works on it.` : ""}`;
  };
  const snapshot = useRef<() => Promise<{ picture: Picture | null; note: string }>>(async () => ({ picture: null, note: "" }));
  // eslint-disable-next-line react-hooks/refs
  snapshot.current = async () => {
    // Without a design (not switched on, or the limit is reached) Tara still sees the picture.
    const name = await ensureDesign().catch(() => null);
    const picture = await chatPicture(await blobOf(shapes.length || pics.length ? merged() : doc), "Picture in the editor");
    const bitmap = await createImageBitmap(await dataBlob(picture.url));
    const seen = bitmap.width;
    bitmap.close();
    if (!name) return { picture, note: "[The attached picture is what my Images editor shows now. No design is open, so you cannot draw on it; you can still change the picture itself with adjust_picture.]" };
    const k = Math.round((doc.width / seen) * 1000) / 1000;
    return {
      picture,
      note:
        `[My Images editor has the design "${name}" open, ${doc.width}×${doc.height} px, and the attached picture is what it shows now (${seen} px wide: multiply positions by ${k} for design pixels). ` +
        `${groundOf(doc) ? "The background is the design's own: change it with edit_design, set-canvas background (a colour or a gradient). " : ""}The design holds only the shapes on top of the picture${selId ? `; I have shape "${selId}" selected, so "this" or "it" means that one` : ""}.${heldNote()} ${HOW}]`,
    };
  };
  useEffect(() => {
    usePanelStore.getState().setDesignLive(() => snapshot.current());
    return () => usePanelStore.getState().setDesignLive(null);
  }, []);
  const saveDesign = async () => {
    const name = designName.trim();
    if (!NAME.test(name)) { setDesignNote("Name it with letters, digits, - and _ (up to 60)."); return; }
    setDesignBusy(true);
    setDesignNote(null);
    try {
      if (openedName.current === name) await flush(name);
      else {
        const { revision } = await designClient.create(name, doc.width, doc.height, groundOf(doc) ?? "#ffffff", shapes);
        known.current = revision;
        onServer.current = knownOf(shapes.filter((item) => item.kind !== "art"));
        ground.current = groundOf(doc) ?? "#ffffff";
      }
      openedName.current = name;
      setLiveName(name);
      setDesignNote("Saved. Tara can open it with her design tools.");
      setDesigns(null);
    } catch (failure) {
      setDesignNote(errorText(failure));
    } finally {
      setDesignBusy(false);
    }
  };

  // Live: what Tara draws arrives as a push; what is drawn here is written a moment after it changes. Both run in one
  // line, one after the other, and each side's changes are laid over the other's (`mergeShapes`), so neither is lost.
  const pull = useCallback((name: string) => {
    const mine = ++pulls.current;
    saving.current = saving.current.then(async () => {
      if (mine !== pulls.current || openedName.current !== name) return;
      const holding = () => Boolean(drag.current || live.current.penId);
      const later = () => { window.setTimeout(() => { if (mine === pulls.current) again.current(name); }, 400); };
      if (holding()) { later(); return; }
      try {
        const opened = await designClient.open(name);
        if (openedName.current !== name) return;
        if (holding()) { later(); return; }
        const base = onServer.current;
        const now = live.current.shapes;
        const next = mergeBoth(base, now, opened.shapes);
        onServer.current = knownOf(opened.shapes);
        known.current = opened.revision;
        reground.current(opened);
        if (next.length === now.length && next.every((item, i) => item === now[i])) return;
        const before = knownOf(now);
        const fresh = next.filter((item) => !before.has(item.id)).length, gone = now.filter((item) => !next.some((one) => one.id === item.id)).length;
        setShapes(next);
        if (fresh || gone) setDid((was) => ({ text: [fresh ? `${fresh} added` : "", gone ? `${gone} removed` : ""].filter(Boolean).join(", "), n: (was?.n ?? 0) + 1 }));
      } catch { /* the next push tries again */ }
    });
  }, []);
  const again = useRef(pull);
  /** Writes what changed here, after whatever is being written or read now. */
  const flush = useCallback((name: string): Promise<void> => {
    const job = saving.current.then(async () => {
      if (openedName.current !== name) return;
      const now = live.current.shapes;
      const operations = designChanges(onServer.current, now);
      if (operations.length) {
        const { revision, runs } = await designClient.save(name, operations);
        if (openedName.current !== name) return;
        const alone = revision === known.current + runs;
        onServer.current = knownOf(now);
        if (alone) known.current = revision;
        // Someone else wrote in between, or the core should draw what the canvas cannot.
        if (!alone || now.some(wantsArt)) again.current(name);
      }
      dirty.current = now !== live.current.shapes;
    });
    saving.current = job.catch(() => undefined);
    return job;
  }, []);
  // Closed before the last change was written: it is written now.
  useEffect(() => () => {
    if (openedName.current && dirty.current) flush(openedName.current).catch(() => undefined);
  }, [flush]);
  useEffect(() => {
    if (!opening) return;
    // The design is already open here: its own stream brings Tara's drawing in. Otherwise open it without asking.
    if (openedName.current === opening.name) { pull(opening.name); return; }
    void openDesign(opening.name, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opening]);
  useEffect(() => {
    if (!liveName) return;
    const stop = new AbortController();
    void watchDesign(liveName, (revision) => { if (!revision || revision > known.current) pull(liveName); }, stop.signal);
    return () => stop.abort();
  }, [liveName, pull]);
  // Written a moment after the last change, only what changed, one write at a time.
  const tries = useRef(0);
  useEffect(() => {
    if (!liveName || openedName.current !== liveName || penId) return;
    if (!designChanges(onServer.current, shapes).length) { dirty.current = false; return; }
    dirty.current = true;
    const timer = window.setTimeout(() => {
      flush(liveName).then(() => {
        if (tries.current) setDesignNote(null);
        tries.current = 0;
      }, (failure) => {
        setDesignNote(errorText(failure));
        // Five more tries, further apart each time; after that the next change tries again.
        if (tries.current < 5) { tries.current++; window.setTimeout(() => setRetry((n) => n + 1), 1500 * 2 ** tries.current); }
      });
    }, 700);
    return () => window.clearTimeout(timer);
  }, [shapes, liveName, penId, flush, retry]);

  const applyCrop = () => { if (crop && crop.width >= 1) commit(cropped(flat(), crop), NONE); };
  /** Text becomes a layer of its own, so it can still be moved and changed. */
  const applyText = () => {
    if (!textAt || !lettering.text.trim()) return;
    const box = letterBox(context(doc), lettering, textAt);
    // Slanted and tall letters reach outside the measured box.
    const pad = Math.ceil(lettering.size * 0.3);
    const canvas = canvasOf(Math.ceil(box.width) + pad * 2, Math.ceil(box.height) + pad * 2);
    lettered(context(canvas), lettering, { x: pad, y: pad });
    const made: Pic = {
      id: textId ?? `text-${crypto.randomUUID().slice(0, 8)}`, canvas, x: textAt.x - pad, y: textAt.y - pad, width: canvas.width, height: canvas.height,
      visible: true, label: lettering.text.trim().slice(0, 30), text: { lettering, dx: pad, dy: pad },
    };
    setPics((list) => (list.some((pic) => pic.id === made.id) ? list.map((pic) => (pic.id === made.id ? made : pic)) : [...list, made]));
    setTextAt(null);
    setTextId(null);
    setSelId(null);
    setPicId(made.id);
    setMode("move");
    setTab("style");
  };
  const editText = (pic: Pic) => {
    if (!pic.text) return;
    const grown = pic.width / pic.canvas.width;
    setColourPicked(true);
    setLettering({ ...pic.text.lettering, size: Math.max(8, Math.round(pic.text.lettering.size * grown)) });
    setTextAt({ x: Math.round(pic.x + pic.text.dx * grown), y: Math.round(pic.y + pic.text.dy * grown) });
    setTextId(pic.id);
    setMode("text");
  };
  const changePic = (id: string, canvas: HTMLCanvasElement) => setPics((list) => list.map((pic) => (pic.id === id ? { ...pic, canvas, text: undefined } : pic)));
  /** The picture (or its selected part) with steps done to it. */
  const stepped = (whole: HTMLCanvasElement): HTMLCanvasElement => {
    if (!selection || whole.width !== doc.width || whole.height !== doc.height) return whole;
    const out = copy();
    const { x, y, width, height } = selection;
    const draw = context(out);
    draw.clearRect(x, y, width, height);
    draw.drawImage(whole, x, y, width, height, x, y, width, height);
    return out;
  };
  const tuned = () => (changed(adjust) ? stepped(withSteps(doc, lookSteps(adjust))) : doc);
  const tunedPic = (target: Pic) => (changed(adjust) ? withSteps(target.canvas, lookSteps(adjust)) : target.canvas);
  const applyAdjust = () => {
    const target = pics.find((item) => item.id === picId);
    if (target) changePic(target.id, tunedPic(target));
    else { const out = tuned(); if (out !== doc) commit(out); }
    setAdjust(NEUTRAL);
  };
  /** Tara's steps on the open picture, as one undo step: here when this browser can, else by the core. Free either way. */
  const takeSteps = async (steps: PenStep[]) => {
    const run = async (canvas: HTMLCanvasElement) => {
      if (doneHere(steps)) return withSteps(canvas, steps);
      const made = await imagesClient.pen((await base64Of(canvas)).picture, steps);
      return canvasFromBase64(made.picture, made.format);
    };
    const target = pics.find((item) => item.id === picId);
    const photo = shapes.find((item) => item.id === selId && item.photo);
    setBusy("ai");
    try {
      if (target) changePic(target.id, await run(target.canvas));
      else if (photo) await laid({ kind: "photo", id: photo.id }, await run(await sourceOf({ kind: "photo", id: photo.id })));
      else if (steps.some((step) => WHOLE.has(step.op))) commit(await run(flat()), NONE);
      else commit(stepped(await run(doc)));
      setDid((was) => ({ text: describeSteps(steps), n: (was?.n ?? 0) + 1 }));
    } catch (failure) {
      setProblem(errorText(failure));
    } finally {
      setBusy(null);
    }
  };
  // The newest `takeSteps`, so steps that arrive one after another each start from the last one's picture.
  const take = useRef({ steps: takeSteps, ask: (async () => undefined) as (ask: AiAsk) => Promise<void> });
  const taken = useRef(0);
  const ran = useRef(0);
  const taking = useRef<Promise<unknown>>(Promise.resolve());
  useEffect(() => {
    if (!tuning || taken.current === tuning.n) return;
    taken.current = tuning.n;
    taking.current = taking.current.then(() => take.current.steps(tuning.steps)).then(() => new Promise((done) => setTimeout(done, 60)));
  }, [tuning]);
  // Each ask is run once: it spends credit.
  useEffect(() => {
    if (!running || ran.current === running.n) return;
    ran.current = running.n;
    taking.current = taking.current.then(() => take.current.ask(running.ask)).then(() => new Promise((done) => setTimeout(done, 60)));
  }, [running]);
  useEffect(() => {
    if (!did) return;
    const timer = window.setTimeout(() => setDid(null), 7000);
    return () => window.clearTimeout(timer);
  }, [did]);
  /** The picture as it looks now: layers, and work not yet applied (sliders, text, crop, extend). Changes nothing. */
  const finished = (): HTMLCanvasElement => {
    const adjusting = mode === "adjust" && pending !== "";
    const target = adjusting ? pics.find((item) => item.id === picId) : undefined;
    const base = adjusting && !target ? tuned() : doc;
    const out = canvasOf(doc.width, doc.height);
    const c = context(out);
    c.drawImage(base, 0, 0);
    for (const pic of pics) if (pic.visible && !(mode === "text" && pic.id === textId)) c.drawImage(pic === target ? tunedPic(pic) : pic.canvas, pic.x, pic.y, pic.width, pic.height);
    for (const shape of shapes) paint(c, shape);
    if (mode === "text" && textAt && pending) lettered(c, lettering, textAt);
    if (mode === "crop" && crop && crop.width >= 1 && crop.height >= 1) return cropped(out, crop);
    if (mode === "extend" && ext) {
      const sides = sidesOf(ext, doc);
      if (sides.left + sides.right + sides.up + sides.down > 0) return extended(out, sides, null);
    }
    return out;
  };
  const applyExtend = (withColour: boolean) => {
    if (!ext) return;
    const sides = sidesOf(ext, doc);
    if (sides.left + sides.right + sides.up + sides.down === 0) return;
    commit(extended(flat(), sides, withColour ? fill : null), NONE);
  };
  const unpaint = () => {
    if (!mask.current || !tint.current) return;
    context(tint.current).clearRect(0, 0, doc.width, doc.height);
    const m = context(mask.current);
    m.fillStyle = "#000";
    m.fillRect(0, 0, mask.current.width, mask.current.height);
    setPainted(false);
    schedule();
  };
  /** What may change, white on black, the size of the picture sent: `part` of it, or what is painted (else selected) over its `place`. */
  const maskFor = (source: HTMLCanvasElement, place: Box | null, part?: Box) => {
    const out = canvasOf(source.width, source.height);
    const m = context(out);
    m.fillStyle = "#000";
    m.fillRect(0, 0, out.width, out.height);
    if (part) { m.fillStyle = "#fff"; m.fillRect(part.x * out.width, part.y * out.height, part.width * out.width, part.height * out.height); }
    else if (place) {
      m.setTransform(out.width / place.width, 0, 0, out.height / place.height, (-place.x * out.width) / place.width, (-place.y * out.height) / place.height);
      if (painted && mask.current) m.drawImage(mask.current, 0, 0);
      else if (selection) { m.fillStyle = "#fff"; m.fillRect(selection.x, selection.y, selection.width, selection.height); }
    }
    if (!m.getImageData(0, 0, out.width, out.height).data.some((value, i) => i % 4 === 0 && value > 0)) throw new Error("Nothing is painted over that picture. Paint on the part to change.");
    const url = out.toDataURL("image/png");
    return url.slice(url.indexOf(",") + 1);
  };
  /** Which picture an AI tool would change now. */
  const aimed = (tool: Tool, all = everything): Target => targetOf({ tool, everything: all, picId, selId, pics, shapes, plain: (pics.length > 0 || shapes.length > 0) && groundOf(doc) !== null });
  /** The pixels of a target, whole: for a picture in a design, its own file and not the part that shows. */
  const sourceOf = async (target: Target): Promise<HTMLCanvasElement> => {
    if (target.kind === "pic") {
      const pic = live.current.pics.find((item) => item.id === target.id);
      if (pic) return pic.canvas;
    } else if (target.kind === "photo") {
      const photo = live.current.shapes.find((item) => item.id === target.id)?.photo;
      if (photo) return canvasFromBlob(await imagesClient.file(photo.picture));
    } else return target.kind === "flat" ? flat() : doc;
    throw new Error("That picture is not here any more.");
  };
  /** Puts a changed picture where it came from; everything else stays. */
  const laid = async (target: Target, made: HTMLCanvasElement) => {
    if (target.kind === "pic") changePic(target.id, made);
    else if (target.kind === "photo") {
      const shape = live.current.shapes.find((item) => item.id === target.id);
      const box = shape && photoBox(shape);
      if (!shape?.photo || !box) throw new Error("That picture is not here any more.");
      try {
        const kept = await imagesClient.keep(await pngBlob(made), `${shape.photo.id}-edited`, crypto.randomUUID());
        const picture = `${kept.spaceSlug}/${kept.saved}`;
        setShapes((list) => list.map((item) => (item.id === target.id && item.photo ? { ...item, photo: { ...item.photo, picture } } : item)));
      } catch (failure) {
        // It was paid for: show it as a layer rather than lose it.
        const id = `pic-${crypto.randomUUID().slice(0, 8)}`;
        setPics((list) => [...list, { id, canvas: shapedLike(made, box), ...box, visible: true, label: "Changed picture" }]);
        setProblem(`The changed picture could not be put in the design, so it is a layer here instead. ${errorText(failure)}`);
      }
    } else if (target.kind === "flat") commit(made, NONE);
    // Layers above keep their places only over a picture of the same size.
    else commit(live.current.shapes.length || live.current.pics.length ? shapedLike(made, live.current.doc, true) : made);
  };
  /** Where all of a target's pixels lie on the picture, for a mask drawn over it. */
  const placeOf = (target: Target, source: HTMLCanvasElement): Box => {
    if (target.kind === "pic") { const { x, y, width, height } = live.current.pics.find((item) => item.id === target.id)!; return { x, y, width, height }; }
    if (target.kind === "photo") {
      const shape = live.current.shapes.find((item) => item.id === target.id)!;
      if (shape.rotate || shape.photo!.turned) throw new Error("That picture is turned, so an area painted over it does not fit. Set its turn to 0 first, or use a tool that needs no painting.");
      return placedIn(photoBox(shape)!, source, shape.photo!.fit);
    }
    return { x: 0, y: 0, width: doc.width, height: doc.height };
  };
  /** Runs one AI tool on one picture. `area` is a part of that picture (0 to 1); without it, what is painted or selected. */
  const perform = async (tool: Tool, input: EditInput, { all, area: part, tara }: { all?: boolean; area?: Box; tara?: boolean } = {}) => {
    const target = aimed(tool, all ?? everything);
    if (target.kind === "choose") {
      setProblem(`There are ${target.count} pictures here. Tap the one to change, then run it again.`);
      setMode("move");
      return;
    }
    setBusy("ai");
    setProblem(null);
    try {
      const whole = await sourceOf(target);
      const source = tool === "upscale" ? fitted(whole) : target.kind === "base" || target.kind === "flat" ? whole : within(whole, 2048);
      const masked = tool === "inpaint" || tool === "erase";
      const mask = masked ? maskFor(source, part ? null : placeOf(target, source), part) : undefined;
      const { picture } = await base64Of(source);
      const made = await imagesClient.edit(tool, picture, { ...input, ...(mask ? { mask } : {}) });
      const result = await canvasFromBase64(made.picture, made.format);
      await laid(target, target.kind === "flat" ? result : shapedLike(result, whole));
      unpaint();
      if (tara) setDid((was) => ({ text: `${AI.find((item) => item.id === tool)?.label ?? "Changed"}${target.kind === "pic" || target.kind === "photo" ? ", only that picture" : ""}`, n: (was?.n ?? 0) + 1 }));
    } catch (failure) {
      setProblem(errorText(failure));
    } finally {
      setBusy(null);
    }
  };
  const runAi = () => perform(ai, {
    ...(spec.prompt && (spec.prompt === "needed" || prompt.trim()) ? { prompt } : {}),
    ...(spec.find ? { find } : {}),
  });
  /** What Tara asked for. More picture past the edges is made for all of it, as in Extend. */
  const runAsk = async ({ tool, area: part, ...input }: AiAsk) => {
    if ((tool === "inpaint" || tool === "erase") && !part) return;
    await perform(tool, input, tool === "outpaint" ? { all: true, tara: true } : { all: false, area: part, tara: true });
  };
  useEffect(() => { take.current = { steps: takeSteps, ask: runAsk }; });
  /** A free change of the chosen picture, made in the browser. */
  const changeChosen = async (target: Target, change: (canvas: HTMLCanvasElement) => HTMLCanvasElement) => {
    setBusy("ai");
    setProblem(null);
    try { await laid(target, change(await sourceOf(target))); } catch (failure) { setProblem(errorText(failure)); } finally { setBusy(null); }
  };
  /** Makes the plain colour around the edges see-through. */
  const clearEdges = (source: HTMLCanvasElement) => {
    const w = source.width, h = source.height;
    const copy = canvasOf(w, h);
    context(copy).drawImage(source, 0, 0);
    const image = context(copy).getImageData(0, 0, w, h);
    const d = image.data;
    const corners = [0, (w - 1) * 4, (h - 1) * w * 4, ((h - 1) * w + w - 1) * 4];
    const base = [0, 1, 2].map((k) => Math.round(corners.reduce((sum, at) => sum + d[at + k]!, 0) / 4));
    const near = (at: number) => d[at + 3]! < 8 || Math.hypot(d[at]! - base[0]!, d[at + 1]! - base[1]!, d[at + 2]! - base[2]!) <= 40;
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
    return copy;
  };
  /** A picture on top, half the size of this one at most, chosen so it can be placed at once. */
  const addPicture = (canvas: HTMLCanvasElement, name: string) => {
    const scale = Math.min(1, (doc.width * 0.5) / canvas.width, (doc.height * 0.5) / canvas.height);
    const width = Math.round(canvas.width * scale), height = Math.round(canvas.height * scale);
    const id = `pic-${crypto.randomUUID().slice(0, 8)}`;
    setPics((list) => [...list, { id, canvas, x: Math.round((doc.width - width) / 2), y: Math.round((doc.height - height) / 2), width, height, visible: true, label: name.slice(0, 30) }]);
    setPicId(id);
    setSelId(null);
    setMode("move");
    setTab("style");
  };
  const dropPic = (id: string) => { setPics((list) => list.filter((pic) => pic.id !== id)); setPicId((was) => (was === id ? null : was)); };
  const resizePic = (id: string, factor: number) => setPics((list) => list.map((pic) => {
    if (pic.id !== id) return pic;
    const width = Math.max(8, Math.round(pic.width * factor)), height = Math.max(8, Math.round(pic.height * factor));
    return { ...pic, x: Math.round(pic.x + (pic.width - width) / 2), y: Math.round(pic.y + (pic.height - height) / 2), width, height };
  }));

  const save = async () => {
    setBusy("keep");
    setProblem(null);
    // A changed picture needs a new key, or the server answers with the file it already kept.
    const sent = sentLayers.current;
    if (sent && (sent.shapes !== shapes || sent.pics !== pics || sent.pending !== pending)) once.current = crypto.randomUUID();
    sentLayers.current = { shapes, pics, pending };
    try {
      const picture = await keepBlob(finished());
      const kept = await imagesClient.keep(picture, prompt.slice(0, 40) || "picture", once.current);
      setSavedAs({ kept, shapes, pics, pending, jpeg: picture.type === "image/jpeg" });
    } catch (failure) {
      setProblem(errorText(failure));
    } finally {
      setBusy(null);
    }
  };
  const exported = async (format: ExportFormat): Promise<Blob> => {
    if (format === "png" || format === "jpg") return exportBlob(finished(), format);
    if (format === "pdf") {
      const canvas = finished();
      return pdfOf(new Uint8Array(await (await exportBlob(canvas, "jpg")).arrayBuffer()), canvas.width, canvas.height);
    }
    // Shapes and text on one plain colour stay sharp at any size: the core draws them from the design itself, for a charge.
    const plain = shapes.length && !pics.length && pending === "" ? groundOf(doc) : null;
    if (!plain) throw new Error("This keeps shapes and text on a plain background, and this picture has more than that. Choose PNG or PDF.");
    const name = await ensureDesign();
    await flush(name);
    if (ground.current !== plain) {
      await designClient.save(name, [{ type: "set-canvas", background: asPaint(plain) }]);
      ground.current = plain;
    }
    return designClient.export(name, format === "svg" ? "svg" : "pdf");
  };
  const download = async (format: ExportFormat) => {
    if (busy) return;
    setBusy("export");
    setProblem(null);
    try {
      downloadBlob(await exported(format), fileNameOf(prompt, format === "vector" ? "pdf" : format));
    } catch (failure) {
      setProblem(`The picture was not exported. ${errorText(failure)}`);
    } finally {
      setBusy(null);
    }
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
    // With layers above the picture a painted stroke would land under them, so the brush draws a line shape on top instead.
    if (L.mode === "brush" && L.inked && !L.selection) {
      const node = { x: p.x, y: p.y, ax: p.x, ay: p.y, bx: p.x, by: p.y };
      const made = newShape("path", { fill: null, stroke: L.brush.color, strokeWidth: Math.max(1, Math.round(L.brush.size)), path: { closed: false, nodes: [node, { ...node }] } });
      if (addShape(made)) { drag.current = { kind: "ink", id: made.id }; return; }
    }
    if (L.mode === "brush" || L.mode === "eraser") {
      const s = new Stroke(L.doc, L.brush, L.mode === "eraser", L.selection, L.view.zoom * (window.devicePixelRatio || 1));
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
    } else if (L.mode === "move") {
      const slop = (touch ? 16 : 7) / L.view.zoom;
      const chosen = L.shapes.find((item) => item.id === L.selId);
      const layer = L.pics.find((item) => item.id === L.picId && item.visible);
      if (layer) {
        const h = hitHandle(layer, p, touch);
        if (h) { drag.current = { kind: "pic-size", id: layer.id, handle: h }; schedule(); return; }
      }
      {
        if (chosen?.kind === "line") {
          const a = { x: chosen.x, y: chosen.y };
          const b = { x: chosen.x + chosen.width, y: chosen.y + chosen.height };
          const nearA = Math.hypot(p.x - a.x, p.y - a.y) <= slop * 1.6;
          const nearB = Math.hypot(p.x - b.x, p.y - b.y) <= slop * 1.6;
          if (nearA || nearB) { drag.current = { kind: "line-end", id: chosen.id, end: nearA ? 0 : 1, fixed: nearA ? b : a }; schedule(); return; }
        } else if (chosen && chosen.kind !== "text" && chosen.kind !== "path") {
          const h = chosen.rotate ? null : hitHandle(boundsOf(chosen), p, touch);
          if (h) { drag.current = { kind: "shape-size", id: chosen.id, handle: h }; schedule(); return; }
        }
        const found = hit(context(L.doc), L.shapes, p, slop);
        setSelId(found?.id ?? null);
        if (found) { setPicId(null); drag.current = { kind: "shape-move", id: found.id, last: p }; }
        else {
          const under = [...L.pics].reverse().find((pic) => pic.visible && p.x >= pic.x && p.x <= pic.x + pic.width && p.y >= pic.y && p.y <= pic.y + pic.height);
          setPicId(under?.id ?? null);
          if (under) drag.current = { kind: "pic-move", id: under.id, last: p };
          // Nothing there: the view moves, so one finger is enough to look around.
          else { drag.current = { kind: "pan", from: screen, view: L.view }; moved.current = true; }
        }
        setEverything(false);
      }
    } else if (L.mode === "shapes") {
      const slop = (touch ? 16 : 7) / L.view.zoom;
      if (L.shapeTool === "path") {
        const pending = L.shapes.find((item) => item.id === L.penId);
        const first = pending?.path?.nodes[0];
        if (pending?.path && first && pending.path.nodes.length >= 3 && Math.hypot(p.x - first.x, p.y - first.y) <= slop * 1.6) {
          setShapes((list) => list.map((item) => (item.id === pending.id ? { ...item, fill: L.ink.fill, path: { ...pending.path!, closed: true } } : item)));
          setPenId(null); setMode("move");
        } else if (pending?.path) {
          const q = { x: p.x, y: p.y, ax: p.x, ay: p.y, bx: p.x, by: p.y };
          setShapes((list) => list.map((item) => (item.id === pending.id ? { ...item, path: { ...pending.path!, nodes: [...pending.path!.nodes, q] } } : item)));
          drag.current = { kind: "pen-handle", id: pending.id, index: pending.path.nodes.length, from: p };
        } else {
          const made = newShape("path", { fill: null, stroke: L.ink.stroke, strokeWidth: Math.max(2, L.ink.strokeWidth), path: { closed: false, nodes: [{ x: p.x, y: p.y, ax: p.x, ay: p.y, bx: p.x, by: p.y }] } });
          if (addShape(made)) { setPenId(made.id); drag.current = { kind: "pen-handle", id: made.id, index: 0, from: p }; }
        }
      } else if (L.shapeTool === "text") {
        if (addShape(newShape("text", { x: Math.round(p.x), y: Math.round(p.y), fill: L.ink.fill, fontSize: L.ink.fontSize }))) setMode("move");
      } else {
        const made = newShape(L.shapeTool, { x: p.x, y: p.y, width: 0, height: 0, fill: L.shapeTool === "line" ? null : L.ink.fill, stroke: L.shapeTool === "line" ? L.ink.stroke : null, strokeWidth: L.shapeTool === "line" ? L.ink.strokeWidth : 0 });
        if (addShape(made)) drag.current = { kind: "shape-make", id: made.id, from: p };
      }
    } else if (L.mode === "text") {
      const there = L.textAt && inside(letterBox(context(L.doc), L.lettering, L.textAt), p);
      if (there && L.textAt) drag.current = { kind: "move", offset: { x: p.x - L.textAt.x, y: p.y - L.textAt.y }, of: "text" };
      else {
        const at = { x: Math.round(p.x), y: Math.round(p.y) };
        if (!colourPicked) {
          const color = readableOn(flat(), letterBox(context(L.doc), L.lettering, at));
          setLettering((now) => ({ ...now, color }));
        }
        setTextAt(at);
      }
    }
    schedule();
  };

  const paintMask = (from: Pt, to: Pt) => {
    const size = live.current.brush.size;
    for (const [canvas, colour] of [[tint.current, "rgb(255, 40, 90)"], [mask.current, "#fff"]] as const) {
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
      case "pic-size": {
        const old = L.pics.find((item) => item.id === d.id);
        // A picture keeps its proportions.
        if (old) { const b = dragHandle(old, d.handle, p, null, old.width / old.height); setPics((list) => list.map((item) => (item.id === d.id ? { ...item, ...b } : item))); }
        break;
      }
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
        if (old) { const b = round(dragHandle(boundsOf(old), d.handle, p, null, old.photo ? old.width / old.height : null)); setShapes((list) => list.map((item) => (item.id === d.id ? { ...item, ...b } : item))); }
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
      setMode("move");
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
    if ((event.key === "Delete" || event.key === "Backspace") && (mode === "move" || mode === "shapes") && selId) { event.preventDefault(); dropShape(); return; }
    if (busy) return;
    if ((event.key === "Delete" || event.key === "Backspace") && mode === "move" && picId) { event.preventDefault(); dropPic(picId); return; }
    const arrow = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, [number, number]>)[event.key];
    if (arrow && mode === "move" && (selId || picId)) {
      event.preventDefault();
      const [dx, dy] = arrow.map((v) => v * (event.shiftKey ? 10 : 1)) as [number, number];
      if (selId) setShapes((list) => list.map((item) => (item.id === selId ? { ...item, x: item.x + dx, y: item.y + dy, path: item.path ? shiftPath(item.path, dx, dy) : null } : item)));
      else setPics((list) => list.map((item) => (item.id === picId ? { ...item, x: item.x + dx, y: item.y + dy } : item)));
      return;
    }
    if (event.key === "Enter") {
      if (mode === "crop") applyCrop();
      else if (mode === "text") applyText();
      else if (mode === "adjust") applyAdjust();
      return;
    }
    if (event.key === "Escape") { setSelId(null); setPicId(null); setSelection(null); setTextAt(null); if (mode === "crop") setCrop({ x: 0, y: 0, width: doc.width, height: doc.height }); return; }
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
  /** Help that a small screen leaves out. What costs credit or changes the picture for good stays a `note`. */
  const tip = (text: string) => <p className="hidden text-xs text-muted-foreground @2xl:block">{text}</p>;
  const slider = (label: string, value: number, min: number, max: number, onChange: (value: number) => void, show?: string) => (
    <Slide label={label} value={value} min={min} max={max} onChange={onChange} show={show} />
  );
  const colour = (label: string, value: string, onChange: (value: string) => void) => (
    <label className="flex items-center gap-2 text-xs text-muted-foreground"><Swatch label={label} value={value} onChange={onChange} />{label}</label>
  );
  const chip = (label: string, on: boolean, onClick: () => void) => (
    <Button key={label} type="button" size="sm" variant={on ? "accent" : "outline"} aria-pressed={on} className="h-10 shrink-0 rounded-pill px-3 @2xl:rounded-md" onClick={onClick}>{label}</Button>
  );

  const sides = sidesOf(ext, doc);
  const grew = sides.left + sides.right + sides.up + sides.down > 0;
  const aiReady = busy === null && (!spec.prompt || spec.prompt === "optional" || prompt.trim().length >= 3) && (!spec.find || find.trim().length > 0) && (!spec.mask || painted || !!selection);

  const extendWithAi = async () => {
    setBusy("ai");
    setProblem(null);
    try {
      const { picture } = await base64Of(flat());
      const made = await imagesClient.edit("outpaint", picture, { prompt, ...sidesOf(ext, doc) });
      commit(await canvasFromBase64(made.picture, made.format), NONE);
    } catch (failure) {
      setProblem(errorText(failure));
    } finally {
      setBusy(null);
    }
  };

  const freely = (change: (canvas: HTMLCanvasElement) => HTMLCanvasElement) => () => { if (chosenPicture) void changeChosen(chosenPicture, change); };
  /** The picture chosen on the canvas, for the tools beside it. */
  const chosenPicture: Target | null = pics.some((item) => item.id === picId && item.visible && !item.text) ? { kind: "pic", id: picId! } : shapes.some((item) => item.id === selId && item.photo) ? { kind: "photo", id: selId! } : null;
  const pickAi = (tool: Tool) => { setAi(tool); setEverything(false); setMode("ai"); };
  const pictureTools = <>
    <Button type="button" size="sm" variant="accent" className="h-10 shrink-0" disabled={busy !== null} title="Uses your credit" onClick={() => void perform("background", {}, { all: false })}><Sparkles aria-hidden="true" />Remove background</Button>
    {([["erase", "Erase"], ["prompt", "Change"], ["replace", "Replace"], ["recolor", "Recolor"]] as const).map(([tool, label]) => <Button key={tool} type="button" size="sm" variant="outline" className="h-10 shrink-0" disabled={busy !== null} onClick={() => pickAi(tool)}>{label}</Button>)}
    <Button type="button" size="sm" variant="outline" className="h-10 shrink-0" disabled={busy !== null} title="Uses your credit" onClick={() => void perform("upscale", {}, { all: false })}>Upscale</Button>
  </>;
  /** The tools for one chosen object: what it looks like, its order, and for a picture what AI can do to it. */
  const chosenPanel = () => {
    const sel = shapes.find((item) => item.id === selId), layer = pics.find((item) => item.id === picId);
    if (!sel && !layer) return note(small ? "Tap a picture, shape or text to choose it." : "Click a picture, shape or text to choose it, then drag it, or drag a corner to resize. Drag where there is nothing to move the view.");
    return <>
      {layer ? <span className="truncate text-xs font-medium">{layer.text ? "Text" : "Picture"}: {layer.label}</span> : null}
      {layer?.text ? <Button type="button" size="sm" variant="accent" className="h-10 w-fit" onClick={() => editText(layer)}><Type aria-hidden="true" />Edit text</Button> : null}
      {chosenPicture ? <div className="flex flex-col gap-2">
        <div className="flex flex-wrap gap-1" role="group" aria-label="AI tools for this picture">{pictureTools}</div>
        {note("These change only this picture and use your credit.")}
        <div className="flex flex-wrap gap-1" role="group" aria-label="Free tools for this picture">
          <Button type="button" size="sm" variant="outline" className="h-10" disabled={busy !== null} onClick={freely(clearEdges)}>Clear plain edges (free)</Button>
          <Button type="button" size="sm" variant="outline" className="h-10" disabled={busy !== null} onClick={freely((canvas) => flipped(canvas, "x"))}>Flip</Button>
        </div>
      </div> : null}
      {layer ? <div className="flex flex-wrap gap-1">
        <Button type="button" size="sm" variant="outline" className="h-10" onClick={() => resizePic(layer.id, 1.15)}>Bigger</Button>
        <Button type="button" size="sm" variant="outline" className="h-10" onClick={() => resizePic(layer.id, 1 / 1.15)}>Smaller</Button>
        <Button type="button" size="sm" variant="outline" className="h-10" onClick={() => dropPic(layer.id)}><Trash2 aria-hidden="true" />Delete</Button>
      </div> : null}
      {sel ? stylePanel(sel) : null}
    </>;
  };
  const layersPanel = () => (
          <div className="flex flex-col gap-1">
            <label className="inline-flex h-10 w-fit cursor-pointer items-center gap-2 rounded-md border px-3 text-sm">
              <ImagePlus aria-hidden="true" className="size-4" />Add a picture
              <input type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml" hidden onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (!file) return;
                void canvasFromFile(file).then((canvas) => addPicture(canvas, file.name), () => setProblem("That file could not be read as a picture."));
              }} />
            </label>
            {pics.length ? (
              <ul className="flex flex-col gap-1" aria-label="Pictures above the photo">
                {[...pics].reverse().map((item) => (
                  <li key={item.id} className="flex items-center gap-1 rounded-md border pl-2">
                    <button type="button" className={`min-h-10 flex-1 truncate text-left text-sm ${item.id === picId ? "font-medium text-primary" : ""}`} aria-pressed={item.id === picId} onClick={() => { setSelId(null); setPicId(item.id); }}>{item.text ? "Text" : "Picture"}: {item.label}</button>
                    <Button type="button" size="sm" variant="ghost" className="h-10" onClick={() => setPics((list) => list.map((pic) => (pic.id === item.id ? { ...pic, visible: !pic.visible } : pic)))}>{item.visible ? "Hide" : "Show"}</Button>
                    <Button type="button" size="icon" variant="ghost" className="size-10" aria-label="Delete picture layer" onClick={() => dropPic(item.id)}><Trash2 aria-hidden="true" /></Button>
                  </li>
                ))}
              </ul>
            ) : null}
            {shapes.length ? (
              <ul className="flex flex-col gap-1" aria-label="Layers, top first">
                {[...shapes].reverse().map((item, row, all) => (
                  <li key={item.id} className={`flex items-center gap-1 rounded-md border pl-2 ${item.id === selId ? "border-primary bg-accent/40" : ""}`}>
                    <button type="button" className="min-h-10 flex-1 truncate text-left text-sm" aria-pressed={item.id === selId} onClick={() => { setPicId(null); setSelId(item.id); }}>
                      {item.kind === "text" ? `Text: ${item.text.slice(0, 24) || "(empty)"}` : { rect: "Rectangle", ellipse: "Ellipse", line: "Line", path: "Path", art: item.photo ? `Picture: ${item.photo.id}` : "Group" }[item.kind]}
                    </button>
                    <Button type="button" size="icon" variant="ghost" className="size-10" aria-label="Move up" disabled={row === 0} onClick={() => reorder(1, item.id)}><ArrowUp aria-hidden="true" /></Button>
                    <Button type="button" size="icon" variant="ghost" className="size-10" aria-label="Move down" disabled={row === all.length - 1} onClick={() => reorder(-1, item.id)}><ArrowDown aria-hidden="true" /></Button>
                    <Button type="button" size="icon" variant="ghost" className="size-10" aria-label="Delete layer" onClick={() => dropShape(item.id)}><Trash2 aria-hidden="true" /></Button>
                  </li>
                ))}
              </ul>
            ) : pics.length ? null : note("Shapes, text and pictures you or Tara add show here, top first.")}
            <Button type="button" variant="outline" className="h-10 w-fit" disabled={!shapes.length && !pics.length} onClick={() => mergeShapes()}>Merge into picture</Button>
            <div className="mt-2 border-t pt-3"><AssetsPanel onUse={addPicture} onTake={() => keepBlob(finished())} asked={brandAsked} /></div>
          </div>
  );
  const stylePanel = (sel: Shape | undefined) => <>
      {sel?.kind !== "line" && sel?.kind !== "art" ? colour("Fill", sel?.fill ?? ink.fill, (value) => edit({ fill: value })) : null}
      {sel?.kind !== "text" && sel?.kind !== "art" ? <>
        {colour("Outline", sel?.stroke ?? ink.stroke, (value) => edit({ stroke: value }))}
        {slider("Outline width", sel?.strokeWidth ?? ink.strokeWidth, 0, 60, (value) => edit({ strokeWidth: value }), `${sel?.strokeWidth ?? ink.strokeWidth} px`)}
      </> : null}
      {sel?.kind === "rect" ? slider("Corner radius", sel.radius, 0, Math.max(10, Math.round(Math.min(Math.abs(sel.width), Math.abs(sel.height)) / 2)), (value) => edit({ radius: value }), `${sel.radius} px`) : null}
      {sel?.kind === "text" ? <>
        <Textarea rows={2} maxLength={400} value={sel.text} onChange={(event) => edit({ text: event.target.value })} aria-label="Words" />
        {slider("Size", sel.fontSize, 8, Math.max(200, Math.round(doc.width / 2)), (value) => edit({ fontSize: value }), `${sel.fontSize} px`)}
        <div className="flex gap-1">{chip("Bold", sel.bold, () => edit({ bold: !sel.bold }))}</div>
      </> : null}
      {sel?.kind === "text" ? <div className="flex flex-wrap gap-1" role="group" aria-label="Text style">
        {chip("Italic", sel.italic, () => edit({ italic: !sel.italic }))}
        {(["left", "center", "right"] as const).map((align) => chip({ left: "Left", center: "Centre", right: "Right" }[align], sel.align === align, () => edit({ align })))}
      </div> : null}
      {sel ? <>
        {slider("Opacity", Math.round(sel.opacity * 100), 0, 100, (value) => edit({ opacity: value / 100 }), `${Math.round(sel.opacity * 100)}%`)}
        {sel.kind !== "line" ? slider("Turn", Math.round(sel.rotate), -180, 180, (value) => edit({ rotate: value }), `${Math.round(sel.rotate)}°`) : null}
        <div className="flex flex-wrap items-center gap-1">
          {chip("Shadow", !!sel.shadow, () => { const u = Math.max(2, Math.round(doc.width / 200)); edit({ shadow: sel.shadow ? null : { x: 0, y: u, blur: u * 3, color: "#00000080" } }); })}
          {sel.kind !== "line" && sel.kind !== "art" ? chip("Two colours", !!sel.gradient, () => edit({ gradient: sel.gradient ? null : { angle: 90, from: sel.fill ?? "#e5484d", to: "#0a84ff" } })) : null}
        </div>
        {sel.gradient ? <>
          <div className="flex gap-3">
            {colour("From", sel.gradient.from.slice(0, 7), (from) => edit({ gradient: { ...sel.gradient!, from } }))}
            {colour("To", sel.gradient.to.slice(0, 7), (to) => edit({ gradient: { ...sel.gradient!, to } }))}
          </div>
          {slider("Direction", Math.round(sel.gradient.angle), 0, 360, (angle) => edit({ gradient: { ...sel.gradient!, angle } }), `${Math.round(sel.gradient.angle)}°`)}
        </> : null}
      </> : null}
      {sel ? <div className="flex flex-wrap gap-1">
        <Button type="button" size="sm" variant="outline" className="h-10" disabled={sel.kind === "art"} onClick={duplicate}>Duplicate</Button>
        <Button type="button" size="sm" variant="outline" className="h-10" onClick={() => reorder(1)}>Forward</Button>
        <Button type="button" size="sm" variant="outline" className="h-10" onClick={() => reorder(-1)}>Back</Button>
        <Button type="button" size="sm" variant="outline" className="h-10" onClick={() => dropShape()}><Trash2 aria-hidden="true" />Delete</Button>
      </div> : null}
  </>;

  const panel = (() => {
    switch (mode) {
      case "move":
        return <>
          <div className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1" role="group" aria-label="Show">
            {([["style", "Selected"], ["layers", `Layers${shapes.length + pics.length ? ` ${shapes.length + pics.length}` : ""}`]] as const).map(([id, label]) => (
              <Button key={id} type="button" size="sm" variant={(tab === "layers") === (id === "layers") ? "outline" : "ghost"} aria-pressed={(tab === "layers") === (id === "layers")} className="h-10" onClick={() => setTab(id)}>{label}</Button>
            ))}
          </div>
          {tab === "layers" ? layersPanel() : chosenPanel()}
        </>;
      case "hand":
        return <>{tip("Drag to move around the picture. Scroll or pinch to zoom. Hold Space with any tool to move.")}</>;
      case "brush":
      case "eraser":
        return <>
          <div className="flex items-center gap-1 @2xl:block">
          <div className="min-w-0 flex-1">{slider("Size", brush.size, 1, 400, (size) => setBrush({ ...brush, size }), `${brush.size} px`)}</div>
          <Button type="button" variant="ghost" size="icon" className="size-10 @2xl:hidden" aria-expanded={fine} aria-label="Softness and opacity" onClick={() => setFine(!fine)}><SlidersHorizontal aria-hidden="true" /></Button>
          </div>
          {small && !fine ? null : mode === "brush" && !selection && (shapes.length || pics.length) ? tip("There are layers above the picture, so a stroke becomes a line layer on top: solid, with no softness.") : <>
          {slider("Softness", Math.round(brush.softness * 100), 0, 100, (v) => setBrush({ ...brush, softness: v / 100 }), `${Math.round(brush.softness * 100)}%`)}
          {slider("Opacity", Math.round(brush.opacity * 100), 5, 100, (v) => setBrush({ ...brush, opacity: v / 100 }), `${Math.round(brush.opacity * 100)}%`)}
          </>}
          {mode === "brush" ? <div className="flex items-center overflow-x-auto [scrollbar-width:none] @2xl:flex-wrap @2xl:overflow-visible" role="group" aria-label="Colour">
            <Swatch label="Any colour" value={brush.color} onChange={(value) => setBrush({ ...brush, color: value })} />
            <span aria-hidden="true" className="mx-1.5 h-5 w-px bg-border" />
            {PAINTS.map(([label, value]) => <button key={value} type="button" title={label} aria-label={label} aria-pressed={brush.color === value} onClick={() => setBrush({ ...brush, color: value })} className="group/paint grid h-10 w-8 shrink-0 place-items-center rounded-pill outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <span style={{ backgroundColor: value }} className="size-5 rounded-full border border-foreground/20 ring-accent ring-offset-2 ring-offset-background transition-transform group-hover/paint:scale-110 group-aria-pressed/paint:scale-110 group-aria-pressed/paint:ring-2 motion-reduce:transition-none" />
            </button>)}
          </div> : null}
          {tip(mode === "eraser" ? "Rubs the picture out to empty. Save as PNG keeps it empty." : selection ? "Painting stays inside the selection." : "Tip: [ and ] change the size.")}
        </>;
      case "select":
        return <>
          {note(selection ? `${selection.width} × ${selection.height} px selected.` : "Drag a box on the picture.")}
          <div className="flex flex-wrap gap-1">
            <Button type="button" size="sm" variant="outline" className="h-10" onClick={() => setSelection({ x: 0, y: 0, width: doc.width, height: doc.height })}>All</Button>
            <Button type="button" size="sm" variant="outline" className="h-10" disabled={!selection} onClick={() => setSelection(null)}>None</Button>
            <Button type="button" size="sm" variant="outline" className="h-10" disabled={!selection} onClick={() => selection && commit(cropped(flat(), selection), NONE)}><Crop aria-hidden="true" />Crop to it</Button>
            <Button type="button" size="sm" variant="outline" className="h-10" disabled={!selection} onClick={() => selection && commit(cleared(flat(), selection), NONE)}>Empty it</Button>
          </div>
          {colour("Fill colour", fill, setFill)}
          <Button type="button" size="sm" variant="outline" className="h-10" disabled={!selection} onClick={() => commit(filled(flat(), selection, fill), NONE)}>Fill it</Button>
          {tip("To choose a picture or shape, use Move. An area limits the brush, and marks the area for Paint and change, Erase and the other AI tools.")}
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
            {colour("Colour", lettering.color, (value) => { setColourPicked(true); setLettering({ ...lettering, color: value }); })}
            {chip("Bold", lettering.bold, () => setLettering({ ...lettering, bold: !lettering.bold }))}
            {chip("Italic", lettering.italic, () => setLettering({ ...lettering, italic: !lettering.italic }))}
          </div>
          <select aria-label="Font" value={lettering.font} onChange={(event) => setLettering({ ...lettering, font: event.target.value })} className="h-10 rounded-md border bg-background px-2 text-sm" style={{ font: fontOf(lettering, 0.4) }}>
            {FONTS.map((font) => <option key={font} value={font} style={{ fontFamily: font }}>{font.split(",")[0]!.replaceAll("'", "")}</option>)}
          </select>
          {note(textAt ? "Drag the text to move it. You can change it again after placing." : "Tap the picture where the text goes.")}
          <div className="flex gap-2">
            <Button type="button" variant="accent" className="h-10" disabled={!textAt || !lettering.text.trim()} onClick={applyText}><Check aria-hidden="true" />Place</Button>
            <Button type="button" variant="outline" className="h-10" disabled={!textAt} onClick={() => { setTextAt(null); setTextId(null); }}>Cancel</Button>
          </div>
        </>;
      case "shapes": {
        const tools: [ShapeTool, string, typeof Square][] = [["rect", "Rectangle", Square], ["ellipse", "Ellipse", Circle], ["line", "Line", Minus], ["path", "Pen (curves)", PenTool]];
        return <>
          <div className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1" role="group" aria-label="Show">
            {([["style", "Draw"], ["tara", "Design file"]] as const).map(([id, label]) => (
              <Button key={id} type="button" size="sm" variant={(tab === "tara") === (id === "tara") ? "outline" : "ghost"} aria-pressed={(tab === "tara") === (id === "tara")} className="h-10" onClick={() => setTab(id)}>{label}</Button>
            ))}
          </div>
          {tab !== "tara" ? <>
          <div className="flex flex-wrap gap-1" role="group" aria-label="Shape tool">
            {tools.map(([id, label, Icon]) => (
              <Button key={id} type="button" size="icon" variant={shapeTool === id ? "accent" : "outline"} aria-pressed={shapeTool === id} aria-label={label} title={label} className="size-10" onClick={() => setShapeTool(id)}><Icon aria-hidden="true" /></Button>
            ))}
          </div>
          {tip(shapeTool === "path" ? "Click to add points; drag to curve. Click the first point to close, or press Enter to finish." : "Drag on the picture to draw it (a tap makes a standard size).")}
          {stylePanel(undefined)}
          </> : null}
          {tab === "tara" ? <div className="flex flex-col gap-2">
            <span className="text-xs font-medium">Design file</span>
            <Input value={designName} maxLength={60} onChange={(event) => setDesignName(event.target.value)} placeholder="Name (letters, digits, - _)" aria-label="Design name" className="h-10" />
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="accent" className="h-10" disabled={designBusy || !designName.trim()} onClick={() => void saveDesign()}><Save aria-hidden="true" />Save design</Button>
              <Button type="button" variant="outline" className="h-10" disabled={designBusy} onClick={() => void loadDesigns()}><FolderOpen aria-hidden="true" />Open…</Button>
            </div>
            {designs ? (designs.length ? <div className="flex flex-wrap gap-1">{designs.map((item) => <Button key={item.name} type="button" size="sm" variant="outline" className="h-10" onClick={() => void openDesign(item.name)}>{item.name}</Button>)}</div> : note("No designs yet."))  : null}
            {note("Saves the shapes (not the photo) as a design Tara can read and change. Free; nothing is charged.")}
          </div> : null}
        </>;
      }
      case "extend":
        return <>
          {tip("Drag the edges outward, or pick a shape. The new space is empty until you fill it.")}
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
        const small = (scale: number) => commit(scaled(flat(), scale), NONE);
        const fits = scaleFor(doc.width, doc.height, 1_000_000);
        return <>
          {note(`Now ${doc.width} × ${doc.height} px (${(doc.width * doc.height / 1_000_000).toFixed(1)} megapixels). Free, in your browser.`)}
          <div className="flex flex-wrap gap-1" role="group" aria-label="Shrink to">
            {[0.75, 0.5, 0.25].map((scale) => <Button key={scale} type="button" size="sm" variant="outline" className="h-10" disabled={Math.min(doc.width, doc.height) * scale < 1} onClick={() => small(scale)}>{Math.round(scale * 100)}%</Button>)}
            <Button type="button" size="sm" variant="outline" className="h-10" disabled={fits >= 1} onClick={() => small(fits)}>Fit Upscale (1 MP)</Button>
          </div>
          {note(fits >= 1 ? "This picture is small enough for Upscale." : `Upscale takes about 1 megapixel at most. Fit Upscale makes this ${Math.round(doc.width * fits)} × ${Math.round(doc.height * fits)} px.`)}
          {note("Shapes and picture layers are painted into the picture first. Shrinking loses detail; Undo brings it back.")}
        </>;
      }
      case "adjust":
        return <>
          <div className={`flex-col gap-1 @2xl:flex ${selection || pics.length ? "flex" : "hidden"}`}>
            <span className="hidden text-xs font-medium @2xl:block">Change</span>
            <div className="flex flex-wrap gap-1">
              {chip(selection ? "Selected area" : "Whole picture", !picId, () => setPicId(null))}
              {pics.map((item) => chip(`Picture: ${item.label.slice(0, 14)}`, picId === item.id, () => setPicId(item.id)))}
            </div>
            {tip(picId ? "Only that picture layer changes." : selection ? `Only the ${selection.width} × ${selection.height} px you selected changes. Drag again to choose another area.` : "Drag a box on the picture to change only that part, or pick a picture layer.")}
            {selection && !picId ? <Button type="button" size="sm" variant="outline" className="h-10 w-fit" onClick={() => setSelection(null)}>Deselect</Button> : null}
          </div>
          {!picId && shapes.some((item) => item.id === selId && item.photo) ? note("The sliders change the picture under the design. To change only the photo you chose, ask Tara: \"make it warmer\".") : null}
          <LookPanel look={adjust} onLook={setAdjust} onApply={applyAdjust} />
          <div className="flex flex-wrap gap-1" role="group" aria-label="Turn and flip">
            <Button type="button" size="icon" variant="outline" className="size-10" aria-label="Turn left" onClick={() => commit(rotated(flat(), 3), NONE)}><RotateCcw aria-hidden="true" /></Button>
            <Button type="button" size="icon" variant="outline" className="size-10" aria-label="Turn right" onClick={() => commit(rotated(flat(), 1), NONE)}><RotateCw aria-hidden="true" /></Button>
            <Button type="button" size="icon" variant="outline" className="size-10" aria-label="Flip left to right" onClick={() => commit(flipped(flat(), "x"), NONE)}><FlipHorizontal2 aria-hidden="true" /></Button>
            <Button type="button" size="icon" variant="outline" className="size-10" aria-label="Flip top to bottom" onClick={() => commit(flipped(flat(), "y"), NONE)}><FlipVertical2 aria-hidden="true" /></Button>
          </div>
        </>;
      case "ai":
        return <>
          <div className="-mx-3 flex gap-1 overflow-x-auto px-3 py-1 [scrollbar-width:none] @2xl:mx-0 @2xl:flex-wrap @2xl:overflow-visible @2xl:p-0" role="radiogroup" aria-label="AI tool">
            {AI.map((item) => <Button key={item.id} type="button" size="sm" variant={item.id === ai ? "accent" : "outline"} role="radio" aria-checked={item.id === ai} className="h-10 shrink-0 rounded-pill px-3 @2xl:rounded-md" onClick={() => setAi(item.id)}>{item.label}</Button>)}
          </div>
          {pics.length || shapes.length ? <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Which picture">
            {pics.filter((item) => item.visible && !item.text).map((item) => chip(item.label.slice(0, 16) || "Picture", !everything && picId === item.id, () => { setEverything(false); setSelId(null); setPicId(item.id); }))}
            {shapes.filter((item) => item.photo).map((item) => chip(item.photo!.id.slice(0, 16), !everything && !picId && selId === item.id, () => { setEverything(false); setPicId(null); setSelId(item.id); }))}
            {!plainBase ? chip("Picture underneath", !everything && !chosenPicture, () => { setEverything(false); setPicId(null); setSelId(null); }) : null}
            {chip("Everything", everything, () => setEverything(true))}
          </div> : null}
          {everything && (pics.length || shapes.length) ? note("Everything is painted into one picture first. A saved design stays as it is; undo brings the layers back.") : null}
          {note(spec.hint)}
          {spec.mask ? <>
            {slider("Pencil size", brush.size, 4, 300, (size) => setBrush({ ...brush, size }), `${brush.size} px`)}
            <Button type="button" size="sm" variant="ghost" className="h-10 self-start" disabled={!painted} onClick={unpaint}><Eraser aria-hidden="true" />Clear painting</Button>
          </> : null}
          {spec.find ? <Input value={find} maxLength={200} onChange={(event) => setFind(event.target.value)} placeholder={spec.find} aria-label={spec.find} className="h-10" /> : null}
          {spec.prompt ? <Textarea rows={2} maxLength={2000} value={prompt} onChange={(event) => setPrompt(event.target.value)} placeholder="Say it in a sentence" aria-label="What to do" /> : null}
          <Button type="button" variant="accent" className="h-10" disabled={!aiReady} onClick={() => void runAi()}><Sparkles aria-hidden="true" />{busy === "ai" ? "Working…" : `Apply: ${spec.label}`}</Button>
          {note("Uses your credit each time. Your own drawing, the photo sliders and PNG, JPEG and PDF export are free.")}
        </>;
    }
  })();

  const cursor = mode === "hand" ? "grab" : mode === "move" ? "default" : BRUSH_MODES.includes(mode) || (mode === "ai" && spec.mask) ? "none" : mode === "text" ? "text" : "crosshair";
  const percent = Math.round(view.zoom * 100);

  // On a small screen these sit in the app's header, so they do not take a row from the picture.
  const travels = <>
      <Button type="button" size="icon" variant="ghost" className="size-10" aria-label="Undo (Ctrl+Z)" title="Undo (Ctrl+Z)" disabled={!canUndo || busy !== null} onClick={() => void travel(-1)}><Undo2 aria-hidden="true" /></Button>
      <Button type="button" size="icon" variant="ghost" className="size-10" aria-label="Redo (Ctrl+Y)" title="Redo (Ctrl+Y)" disabled={!canRedo || busy !== null} onClick={() => void travel(1)}><Redo2 aria-hidden="true" /></Button>
  </>;
  const keeps = <>
      <Button type="button" variant="ghost" className={small ? "size-10 rounded-pill p-0" : "h-10 border-border px-3"} disabled={busy !== null || saved !== null} title="Keep it in your Spaces" onClick={() => void save()}>{saved ? <Check aria-hidden="true" /> : <Save aria-hidden="true" />}<span className={small ? "sr-only" : ""}>{busy === "keep" ? "Saving…" : saved ? "Saved" : "Save"}</span></Button>
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button type="button" variant="accent" className={small ? "size-10 rounded-pill p-0" : "h-10 px-3"} title="Export" disabled={busy !== null} />}><Download aria-hidden="true" /><span className={small ? "sr-only" : ""}>{busy === "export" ? "Exporting…" : "Export"}</span></DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-56">
          <DropdownMenuItem className="min-h-10" onClick={() => void download("png")}>PNG, best quality</DropdownMenuItem>
          <DropdownMenuItem className="min-h-10" onClick={() => void download("jpg")}>JPEG, smaller file</DropdownMenuItem>
          <DropdownMenuItem className="min-h-10" onClick={() => void download("pdf")}>PDF, for print</DropdownMenuItem>
          {shapes.length && !pics.length ? <>
            <DropdownMenuItem className="min-h-10" onClick={() => void download("svg")}>SVG, sharp at any size ($0.005)</DropdownMenuItem>
            <DropdownMenuItem className="min-h-10" onClick={() => void download("vector")}>PDF, sharp at any size ($0.005)</DropdownMenuItem>
          </> : null}
          <DropdownMenuItem className="min-h-10" onClick={() => { choose("move"); setTab("layers"); setBrandAsked((n) => n + 1); }}>Add to your brand…</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
  </>;

  return <section
    ref={root}
    tabIndex={-1}
    aria-label="Images"
    onKeyDown={key}
    onKeyUp={(event) => { if (event.key === " ") space.current = false; }}
    className="@container flex min-h-0 flex-1 flex-col outline-none"
  >
    <AppBar slot={bar} crumbs={[{ label: "Images" }]} menu={[
      { label: "New picture", icon: Plus, onSelect: onExit, disabled: busy !== null },
      { label: "Start from another picture…", icon: ImagePlus, onSelect: onOpen },
      ...(small ? [{ label: "Zoom in", icon: Plus, onSelect: () => nudge(1.25) }] : []),
    ]}>{small ? <>{travels}{keeps}</> : null}</AppBar>
    {small ? <p className="sr-only" aria-live="polite">{saved ? `Saved in ${saved.space}` : ""}</p> : <div className="flex shrink-0 items-center gap-1 border-b p-1">
      {travels}
      <Button type="button" variant="ghost" className="hidden h-10 px-2 @2xl:inline-flex" title="Close this and start a new picture" disabled={busy !== null} onClick={onExit}><Plus aria-hidden="true" />New</Button>
      <span className="min-w-0 flex-1 truncate px-2 text-right text-xs text-muted-foreground" aria-live="polite">{saved ? `In ${saved.space} as ${saved.saved}${savedAs?.jpeg ? " (JPEG: the PNG was over 8 MB)" : ""}` : unsaved ? "Not saved" : ""}</span>
      {keeps}
    </div>}
    {problem ? <div role="alert" className="flex shrink-0 items-center gap-2 border-b bg-destructive/10 py-1 pl-3 pr-1 text-sm text-destructive"><p className="min-w-0 flex-1">{problem}</p><Button type="button" variant="ghost" className="h-10" onClick={() => setProblem(null)}>Dismiss</Button></div> : null}
    <div className="flex min-h-0 flex-1 flex-col @2xl:flex-row">
      <div inert={busy === "ai"} className={`order-3 shrink-0 px-1 py-1 @2xl:order-none @2xl:flex @2xl:w-[4.5rem] @2xl:flex-col @2xl:gap-0.5 @2xl:overflow-y-auto @2xl:border-r @2xl:p-1 ${talking ? "hidden" : "flex"}`} role="toolbar" aria-label="Tools">
        {TOOL_LIST.map((tool) => {
          const on = tool.id === mode;
          return <Button key={tool.id} type="button" variant={on ? "accent" : "ghost"} aria-pressed={on} title={`${tool.label} (${tool.key})`} className={`${TOOL} @2xl:flex-none ${LESS_USED.includes(tool.id) ? "hidden @2xl:inline-flex" : ""}`} onClick={() => { if (on && small && tool.id === "move") setTab(tab === "layers" ? "style" : "layers"); else choose(on && small ? "move" : tool.id); }}>
            <tool.icon aria-hidden="true" /><span>{tool.label}</span>
          </Button>;
        })}
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button type="button" variant={LESS_USED.includes(mode) ? "accent" : "ghost"} className={`${TOOL} @2xl:hidden`} title="More tools" />}><Ellipsis aria-hidden="true" /><span>More</span></DropdownMenuTrigger>
          <DropdownMenuContent align="end" side="top">
            {TOOL_LIST.filter((tool) => LESS_USED.includes(tool.id)).map((tool) => <DropdownMenuItem key={tool.id} className="min-h-10" onClick={() => choose(tool.id)}><tool.icon aria-hidden="true" />{tool.label}</DropdownMenuItem>)}
          </DropdownMenuContent>
        </DropdownMenu>
        <Button type="button" variant="ghost" className={`${TOOL} text-accent @2xl:hidden`} title="Ask Tara" onClick={() => setTalking(true)}><Sparkles aria-hidden="true" /><span>Ask Tara</span></Button>
      </div>
      <div ref={box} className="relative order-1 min-h-40 min-w-0 flex-1 overflow-hidden bg-muted/40 @2xl:order-none @2xl:min-h-[16rem] @2xl:bg-muted/60">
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
          {selection ? <span className="pointer-events-auto flex items-center gap-1 rounded-md border bg-background/90 py-0.5 pl-2 pr-0.5 text-xs tabular-nums shadow-sm backdrop-blur">
            Selection {selection.width} × {selection.height}
            <button type="button" className="grid size-8 place-items-center rounded hover:bg-muted" aria-label="Clear selection" onClick={() => setSelection(null)}>✕</button>
          </span> : null}
          <span className="hidden rounded-md border bg-background/90 px-2 py-1 text-xs tabular-nums text-muted-foreground shadow-sm backdrop-blur @2xl:block">{doc.width} × {doc.height}</span>
        </div>
        {small && Math.abs(view.zoom / fitZoom - 1) > 0.01 ? <DropdownMenu>
          <DropdownMenuTrigger render={<Button type="button" variant="ghost" className="absolute right-1.5 bottom-1.5 h-10 rounded-pill bg-background/70 px-3 text-xs tabular-nums backdrop-blur @2xl:hidden" aria-label={`Zoom, ${percent}%`} />}>{percent}%</DropdownMenuTrigger>
          <DropdownMenuContent align="end" side="top">
            <DropdownMenuItem className="min-h-10" onClick={() => nudge(1.25)}><Plus aria-hidden="true" />Zoom in</DropdownMenuItem>
            <DropdownMenuItem className="min-h-10" onClick={() => nudge(0.8)}><Minus aria-hidden="true" />Zoom out</DropdownMenuItem>
            <DropdownMenuItem className="min-h-10" onClick={() => { moved.current = false; fit(doc); }}><Maximize2 aria-hidden="true" />Fit {doc.width} × {doc.height}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu> : null}
        <div className="pointer-events-auto absolute bottom-1 left-1 hidden items-center gap-0.5 rounded-lg border bg-background/90 p-0.5 shadow-sm backdrop-blur @2xl:flex">
          <Button type="button" size="icon" variant="ghost" className="size-10" aria-label="Zoom out" onClick={() => nudge(0.8)}><Minus aria-hidden="true" /></Button>
          <button type="button" className="h-10 min-w-12 rounded-md px-1 text-xs tabular-nums hover:bg-muted" aria-label="Zoom to 100 percent" onClick={() => { moved.current = true; setView((v) => zoomAt(v, { x: area2().width / 2, y: area2().height / 2 }, clampZoom(1))); }}>{percent}%</button>
          <Button type="button" size="icon" variant="ghost" className="size-10" aria-label="Zoom in" onClick={() => nudge(1.25)}><Plus aria-hidden="true" /></Button>
          <Button type="button" size="icon" variant="ghost" className="size-10" aria-label="Fit to window (0)" onClick={() => { moved.current = false; fit(doc); }}><Maximize2 aria-hidden="true" /></Button>
        </div>
        {mode === "move" && chosenPicture && !small ? <div className="absolute inset-x-1 bottom-1.5 flex justify-center @2xl:bottom-14">
          <div className="flex max-w-full gap-1 overflow-x-auto rounded-lg border bg-background/95 p-1 shadow-md backdrop-blur [scrollbar-width:none]" role="toolbar" aria-label="Tools for the chosen picture">{pictureTools}</div>
        </div> : null}
        {did ? <div key={did.n} role="status" className="pointer-events-none absolute inset-x-2 top-11 flex justify-center">
          <span className="flex max-w-full items-start gap-2 rounded-lg border bg-background/95 px-3 py-2 text-sm shadow-md animate-in fade-in slide-in-from-top-2"><Sparkles aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-primary" /><span className="min-w-0 break-words"><span className="font-medium">Tara:</span> {did.text}</span></span>
        </div> : null}
        {busy === "ai" ? <div className="absolute inset-0 grid place-items-center bg-background/50 text-sm backdrop-blur-[1px]" role="status">Working on it…</div> : null}
      </div>
      <div inert={busy === "ai"} className={`order-2 max-h-[38%] shrink-0 flex-col overflow-hidden border-t @2xl:order-none @2xl:flex @2xl:max-h-none @2xl:w-72 @2xl:border-t-0 @2xl:border-l ${talking || mode === "hand" || (mode === "move" && tab !== "layers" && !selId && !picId) ? "hidden" : "flex"}`}>
      <ScrollArea className="min-h-0 flex-initial @2xl:flex-1">
        <div className="flex flex-col gap-2 px-3 py-2 @2xl:gap-3 @2xl:p-3">
          <h2 className="sr-only text-sm font-medium @2xl:not-sr-only">{TOOL_LIST.find((tool) => tool.id === mode)!.label}</h2>
          {panel}
        </div>
      </ScrollArea>
      </div>
    </div>
    <form className={`shrink-0 flex-col gap-1 px-2 py-1 @2xl:flex @2xl:border-t @2xl:p-2 ${talking || designNote ? "flex" : "hidden"}`} onSubmit={(event) => { event.preventDefault(); void askTara(); }}>
      <div className={`relative items-center gap-1 @2xl:flex @2xl:gap-2 ${talking ? "flex" : "hidden"}`}>
        {small && talking ? <Button type="button" variant="ghost" size="icon" className="size-10 shrink-0 rounded-pill" aria-label="Back to the tools" onClick={() => setTalking(false)}><X aria-hidden="true" /></Button> : null}
        <Input key={small && talking ? "asked" : "always"} autoFocus={small && talking} value={asking} maxLength={500} onChange={(event) => setAsking(event.target.value)} placeholder="Ask Tara: warmer, add a title…" aria-label="Tell Tara what to change" className="h-12 min-w-0 flex-1 rounded-pill pr-13 pl-4 @2xl:h-10 @2xl:rounded-md @2xl:px-3" />
        <Button type="submit" variant="accent" className="absolute right-1 size-10 rounded-pill p-0 @2xl:static @2xl:h-10 @2xl:w-auto @2xl:rounded-md @2xl:px-3" title="Ask Tara" disabled={!asking.trim() || designBusy || busy !== null}><Sparkles aria-hidden="true" /><span className="sr-only @2xl:not-sr-only">Ask Tara</span></Button>
      </div>
      {designNote || (liveName && !small) ? <p className="truncate px-1 text-xs text-muted-foreground" role="status">{designNote ?? `Live: you and Tara both draw in "${liveName}", saved as you go.`}</p> : null}
    </form>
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
