"use client";

import { useEffect, useRef, useState } from "react";
import { ImagePlus, Sparkles } from "lucide-react";

import { AppBar } from "@/components/panel/app-bar";
import { ImageEditor } from "@/components/panel/image-editor";
import { Button } from "@tara/ui/ui/button";
import { Textarea } from "@tara/ui/ui/textarea";
import { errorText } from "@/lib/api";
import { canvasFromBase64, canvasFromBlob, canvasOf } from "@/lib/images/editor";
import { imagesClient, SHAPES, type Shape, type Tool } from "@/lib/images/client";
import { usePanelStore } from "@/stores/panel-store";

const FILES = "image/png,image/jpeg,image/webp";
const TOOLS: Tool[] = ["prompt", "inpaint", "erase", "replace", "recolor", "sketch", "outpaint", "background", "upscale"];

/**
 * Images: make a picture from words, then edit it in a canvas editor that runs in this tab (brush, selection, crop,
 * text, extend, colour, undo: no server). Only the AI tools and Save call the core, and each AI press uses your
 * credit. Nothing goes to your Spaces until Save. Tara's `draw_image` only fills in the description. Every picture
 * made or changed by a model is also kept by the core for abuse review (see AGENTS.md).
 */
export function ImagesApp({ bar }: { bar: HTMLElement | null }) {
  const ask = usePanelStore((state) => state.imageAsk);
  const clear = usePanelStore((state) => state.setImageAsk);
  const [prompt, setPrompt] = useState("");
  const [shape, setShape] = useState<Shape>("1:1");
  /** The picture being edited, if any. Replacing it starts a fresh editor. */
  const [picture, setPicture] = useState<{ canvas: HTMLCanvasElement; id: number } | null>(null);
  const [request, setRequest] = useState<{ tool: Tool; text: string; n: number } | null>(null);
  const [placing, setPlacing] = useState<{ prompt: string; x: number; y: number; width: number; height: number; n: number } | null>(null);
  const [opening, setOpening] = useState<{ name: string; n: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const chooser = useRef<HTMLInputElement>(null);
  const count = useRef(0);

  const show = (canvas: HTMLCanvasElement) => setPicture({ canvas, id: ++count.current });

  useEffect(() => {
    if (!ask) return;
    if (ask.place) {
      // Tara asked for a picture on the design: the editor makes it and lays it above the photo.
      setPicture((now) => now ?? { canvas: canvasOf(1024, 1024), id: ++count.current });
      setPlacing({ prompt: ask.prompt, ...ask.place, n: ++count.current });
      clear(null);
      return;
    }
    if (ask.design) {
      // Tara drew in a design: show it, live. A picture already being edited stays and gets the shapes on top.
      setPicture((now) => now ?? { canvas: canvasOf(1024, 1024), id: ++count.current });
      setOpening({ name: ask.design, n: ++count.current });
      clear(null);
      return;
    }
    const wanted = TOOLS.find((item) => item === ask.tool);
    if (wanted) setRequest({ tool: wanted, text: ask.prompt, n: ++count.current });
    else {
      setPrompt(ask.prompt);
      setPicture(null);
    }
    clear(null);
  }, [ask, clear]);

  const make = async () => {
    setBusy(true);
    setProblem(null);
    try {
      const made = await imagesClient.make(prompt, shape);
      show(await canvasFromBase64(made.picture, made.format));
    } catch (failure) {
      setProblem(errorText(failure));
    } finally {
      setBusy(false);
    }
  };
  const open = async (file: File | undefined) => {
    if (!file) return;
    setProblem(null);
    try {
      show(await canvasFromBlob(file));
    } catch {
      setProblem("That file could not be read as a picture.");
    }
  };

  const picker = <input ref={chooser} type="file" accept={FILES} hidden onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; void open(file); }} />;

  if (picture) {
    return <>
      {picker}
      <ImageEditor
        key={picture.id}
        bar={bar}
        start={picture.canvas}
        request={request}
        opening={opening}
        placing={placing}
        onOpen={() => chooser.current?.click()}
        onExit={() => { setPicture(null); setRequest(null); }}
      />
    </>;
  }

  return <section aria-label="Images" className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3">
    <AppBar slot={bar} crumbs={[{ label: "Images" }]} menu={[
      { label: "Start from a picture…", icon: ImagePlus, onSelect: () => chooser.current?.click() },
    ]} />
    {picker}
    <Textarea rows={3} maxLength={2000} value={prompt} onChange={(event) => setPrompt(event.target.value)} placeholder="Describe the picture: subject, style, mood" aria-label="Describe the picture" />
    <div className="flex flex-wrap items-center gap-2">
      <select aria-label="Shape" value={shape} onChange={(event) => setShape(event.target.value as Shape)} className="h-10 rounded-md border bg-background px-2 text-sm">
        {SHAPES.map((value) => <option key={value} value={value}>{value}</option>)}
      </select>
      <Button type="button" variant="accent" className="h-10" disabled={busy || prompt.trim().length < 3} onClick={() => void make()}>
        <Sparkles aria-hidden="true" />{busy ? "Making…" : "Make"}
      </Button>
      <Button type="button" variant="outline" className="h-10" onClick={() => chooser.current?.click()}><ImagePlus aria-hidden="true" />Start from a picture</Button>
    </div>
    <span className="text-xs text-muted-foreground">Making a picture uses your credit. Bring a picture of yours to paint, crop, add text, extend or change it. Those edits run in your browser and are free.</span>
    {problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : null}
  </section>;
}
