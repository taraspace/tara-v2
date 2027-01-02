"use client";

import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import { Download, Eraser, ImagePlus, MessageSquarePlus, Pencil, Trash2, Undo2 } from "lucide-react";

import { AppBar } from "@/components/panel/app-bar";
import { Button } from "@tara/ui/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioTile, DropdownMenuTrigger } from "@tara/ui/ui/dropdown-menu";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { errorText } from "@/lib/api";
import { download } from "@/lib/download";
import { dataBlob, PICTURE_TYPES, shrink, sizeWithin, toPicture, type Picture } from "@/lib/pictures";
import { usePanelStore } from "@/stores/panel-store";

// Paint, not interface colours: they are the same in light and dark.
const PAPER = "#ffffff";
const PAINTS = [["Black", "#111111"], ["Red", "#e5484d"], ["Orange", "#f76b15"], ["Yellow", "#ffc53d"], ["Green", "#30a46c"], ["Blue", "#0090ff"], ["Violet", "#8e4ec6"], ["White", PAPER]] as const;
const SIZES = [["Fine", 4], ["Medium", 12], ["Thick", 32]] as const;
const BLANK = { width: 1200, height: 900 };
const UNDOS = 15;

/** The dot that stands for a line size. */
const dot = (at: number) => ({ width: 4 + at * 4, height: 4 + at * 4 });

const contextOf = (canvas: HTMLCanvasElement) => canvas.getContext("2d", { willReadFrequently: true });

/** Keeps what is on the canvas, so the next change can be undone. */
function remembered(canvas: HTMLCanvasElement | null, history: RefObject<ImageData[]>) {
  const draw = canvas && contextOf(canvas);
  if (!draw) return;
  history.current = [...history.current.slice(1 - UNDOS), draw.getImageData(0, 0, draw.canvas.width, draw.canvas.height)];
}

function blank(canvas: HTMLCanvasElement | null, width: number, height: number) {
  if (!canvas) return;
  canvas.width = width;
  canvas.height = height;
  const draw = contextOf(canvas);
  if (!draw) return;
  draw.fillStyle = PAPER;
  draw.fillRect(0, 0, width, height);
}

export function PaintApp({ bar, onAdd }: { bar: HTMLElement | null; onAdd: (picture: Picture) => string | null }) {
  const painting = usePanelStore((state) => state.painting);
  const setPainting = usePanelStore((state) => state.setPainting);
  const canvas = useRef<HTMLCanvasElement>(null);
  const chooser = useRef<HTMLInputElement>(null);
  /** What the canvas shows, so only a picture from outside is drawn again. */
  const shown = useRef<string | null | undefined>(undefined);
  const history = useRef<ImageData[]>([]);
  const last = useRef<{ x: number; y: number } | null>(null);
  const [color, setColor] = useState<string>(PAINTS[0][1]);
  const [size, setSize] = useState<number>(SIZES[1][1]);
  const [erasing, setErasing] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const paintName = PAINTS.find(([, value]) => value === color)?.[0] ?? color;
  const sizeAt = SIZES.findIndex(([, value]) => value === size);

  const context = () => (canvas.current ? contextOf(canvas.current) : null);
  const remember = () => remembered(canvas.current, history);
  const keep = () => {
    if (!canvas.current) return;
    const url = canvas.current.toDataURL("image/png");
    shown.current = url;
    setPainting(url);
  };
  useEffect(() => {
    if (painting === shown.current) return;
    if (!painting) {
      blank(canvas.current, BLANK.width, BLANK.height);
      shown.current = painting;
      return;
    }
    let stale = false;
    const image = new Image();
    image.onload = () => {
      if (stale) return;
      // A picture opened over a drawing can be undone.
      if (shown.current !== undefined) remembered(canvas.current, history);
      const fit = sizeWithin(image.naturalWidth, image.naturalHeight, 1600);
      blank(canvas.current, fit.width, fit.height);
      canvas.current?.getContext("2d")?.drawImage(image, 0, 0, fit.width, fit.height);
      shown.current = painting;
    };
    image.src = painting;
    return () => {
      stale = true;
    };
  }, [painting]);

  const point = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    return { x: ((event.clientX - box.left) / box.width) * event.currentTarget.width, y: ((event.clientY - box.top) / box.height) * event.currentTarget.height };
  };
  const stroke = (to: { x: number; y: number }) => {
    const draw = context();
    const from = last.current;
    if (!draw || !from) return;
    draw.strokeStyle = erasing ? PAPER : color;
    // The same line looks the same on a small picture and a large one.
    draw.lineWidth = (size * (erasing ? 3 : 1) * Math.max(draw.canvas.width, draw.canvas.height)) / BLANK.width;
    draw.lineCap = "round";
    draw.lineJoin = "round";
    draw.beginPath();
    draw.moveTo(from.x, from.y);
    draw.lineTo(to.x, to.y);
    draw.stroke();
    last.current = to;
  };
  const end = () => {
    if (!last.current) return;
    last.current = null;
    keep();
  };

  const undo = () => {
    const back = history.current.pop();
    if (!back || !canvas.current) return;
    canvas.current.width = back.width;
    canvas.current.height = back.height;
    context()?.putImageData(back, 0, 0);
    keep();
  };
  const open = async (files: File[]) => {
    try {
      setPainting(await shrink(files[0]!));
      setProblem(null);
    } catch (failure) {
      setProblem(errorText(failure, "That picture could not be read."));
    }
  };
  const save = async () => {
    if (!canvas.current) return;
    try {
      download("drawing.png", await dataBlob(canvas.current.toDataURL("image/png")));
      setProblem(null);
    } catch {
      setProblem("The drawing could not be saved.");
    }
  };
  const add = async () => {
    if (!canvas.current) return;
    try {
      const picture = await toPicture(await dataBlob(canvas.current.toDataURL("image/png")), "Drawing");
      setProblem(onAdd(picture));
    } catch (failure) {
      setProblem(errorText(failure, "The drawing could not be added."));
    }
  };

  return <div className="flex min-h-0 flex-1 flex-col">
    {/* One slim row: colour and line size each open their choices. */}
    <div className="flex items-center gap-1 border-b border-border px-2 py-1">
      <Button type="button" size="icon-xs" variant={erasing ? "ghost" : "secondary"} aria-label="Pen" title="Pen" aria-pressed={!erasing} onClick={() => setErasing(false)}><Pencil aria-hidden="true" /></Button>
      <Button type="button" size="icon-xs" variant={erasing ? "secondary" : "ghost"} aria-label="Eraser" title="Eraser" aria-pressed={erasing} onClick={() => setErasing(true)}><Eraser aria-hidden="true" /></Button>
      <span className="mx-1 h-4 w-px bg-border" aria-hidden="true" />
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button type="button" size="icon-xs" variant="ghost" aria-label={`Colour: ${paintName}`} title="Colour" />}>
          <span className="size-4 rounded-full border border-border" style={{ backgroundColor: color }} aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent className="min-w-0">
          <DropdownMenuRadioGroup aria-label="Colour" className="grid grid-cols-4 gap-1" value={erasing ? null : color} onValueChange={(value: string) => { setColor(value); setErasing(false); }}>
            {PAINTS.map(([name, value]) => <DropdownMenuRadioTile key={value} value={value} aria-label={name} title={name}>
              <span className="size-5 rounded-full border border-border" style={{ backgroundColor: value }} aria-hidden="true" />
            </DropdownMenuRadioTile>)}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button type="button" size="icon-xs" variant="ghost" aria-label={`Line size: ${SIZES[sizeAt]![0]}`} title="Line size" />}>
          <span className="rounded-full bg-foreground" style={dot(sizeAt)} aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent className="min-w-0">
          <DropdownMenuRadioGroup aria-label="Line size" className="flex gap-1" value={size} onValueChange={(value: number) => setSize(value)}>
            {SIZES.map(([name, value], at) => <DropdownMenuRadioTile key={name} value={value} aria-label={name} title={name}>
              <span className="rounded-full bg-foreground" style={dot(at)} aria-hidden="true" />
            </DropdownMenuRadioTile>)}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
    <ScrollArea className="flex-1">
      <div className="p-3">
        <canvas
          ref={canvas}
          aria-label="Drawing"
          className="block h-auto w-full cursor-crosshair touch-none rounded-lg border border-border"
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            remember();
            last.current = point(event);
            stroke(last.current);
          }}
          onPointerMove={(event) => { if (last.current) stroke(point(event)); }}
          onPointerUp={end}
          onPointerCancel={end}
        />
      </div>
    </ScrollArea>
    {problem ? <p role="status" className="px-3 pb-1 text-sm text-muted-foreground">{problem}</p> : null}
    <input
      ref={chooser}
      type="file"
      accept={PICTURE_TYPES}
      hidden
      onChange={(event) => {
        const files = [...(event.target.files ?? [])];
        // Emptied so that choosing the same file again still counts.
        event.target.value = "";
        if (files.length) void open(files);
      }}
    />
    <AppBar slot={bar} menu={[
      { label: "Open picture…", icon: ImagePlus, onSelect: () => chooser.current?.click() },
      { label: "Download as PNG", icon: Download, onSelect: () => void save() },
      { label: "Clear drawing", icon: Trash2, onSelect: () => { remember(); blank(canvas.current, BLANK.width, BLANK.height); keep(); }, separated: true },
    ]}>
      <Button type="button" variant="ghost" size="icon-xs" aria-label="Undo" title="Undo" onClick={undo}><Undo2 aria-hidden="true" /></Button>
      <Button type="button" variant="accent" size="xs" aria-label="Add to chat" title="Add to chat" onClick={() => void add()}><MessageSquarePlus aria-hidden="true" /><span className="hidden @3xs:inline">Add to chat</span></Button>
    </AppBar>
  </div>;
}
