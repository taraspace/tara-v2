"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Check, ImagePlus, LoaderCircle, Shapes, Sparkles, Square } from "lucide-react";

import { confirmAction } from "@/components/confirm-host";
import { AppBar } from "@/components/panel/app-bar";
import { AssetsPanel } from "@/components/panel/image-assets";
import { ImageEditor } from "@/components/panel/image-editor";
import { Button } from "@tara/ui/ui/button";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { Textarea } from "@tara/ui/ui/textarea";
import { errorText } from "@/lib/api";
import { canvasFromBase64, canvasFromBlob, canvasOf, context } from "@/lib/images/editor";
import { inBrand, type Kit } from "@/lib/images/assets";
import { designClient, type DesignFile } from "@/lib/images/design";
import { imagesClient, SHAPES, TOOLS, type PenStep, type Shape, type Tool } from "@/lib/images/client";
import type { AiAsk } from "@/lib/images/target";
import { sniff, spacesClient } from "@/lib/spaces/client";
import { usePanelStore, type ChatPictureSource } from "@/stores/panel-store";

const FILES = "image/png,image/jpeg,image/webp";

async function chatPicture(file: ChatPictureSource): Promise<Blob> {
  if ("blob" in file) return file.blob;
  if ("url" in file) {
    const answer = await fetch(file.url, { credentials: "include" });
    if (!answer.ok) throw new Error("That picture could not be loaded. Try again.");
    return answer.blob();
  }
  const body = await spacesClient.read(file.space, file.id);
  return new Blob([body], { type: sniff(new Uint8Array(body)) });
}

/**
 * Images: make a picture from words, then edit it in a canvas editor that runs in this tab (brush, selection, crop,
 * text, extend, colour, undo: no server). Only the AI tools and Save call the core, and each AI run uses your
 * credit. Nothing goes to your Spaces until Save, but a picture changed inside a design, which is kept there. Every picture
 * made or changed by a model is also kept by the core for abuse review (see docs/areas/images.md).
 */
export function ImagesApp({ bar }: { bar: HTMLElement | null }) {
  const ask = usePanelStore((state) => state.imageAsk);
  const clear = usePanelStore((state) => state.setImageAsk);
  const [prompt, setPrompt] = useState("");
  const [kits, setKits] = useState<Kit[]>([]);
  /** The brand's colours are left out of the next picture made here. */
  const [plain, setPlain] = useState(false);
  const brand = kits.find((kit) => kit.everyTime && kit.colors.length);
  const [shape, setShape] = useState<Shape>("1:1");
  /** The picture being edited, if any. Replacing it starts a fresh editor. */
  const [picture, setPicture] = useState<{ canvas: HTMLCanvasElement; id: number } | null>(null);
  const [request, setRequest] = useState<{ tool: Tool; text: string; n: number } | null>(null);
  const [running, setRunning] = useState<{ ask: AiAsk; n: number } | null>(null);
  const [opening, setOpening] = useState<{ name: string; n: number } | null>(null);
  const [tuning, setTuning] = useState<{ steps: PenStep[]; n: number } | null>(null);
  const [recent, setRecent] = useState<DesignFile[]>([]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const chooser = useRef<HTMLInputElement>(null);
  const count = useRef(0);

  const unsaved = useRef(false);
  const onUnsaved = useCallback((now: boolean) => { unsaved.current = now; }, []);

  /** Swaps the picture. What Tara asked of the last one goes with it: a new editor would do it again, on the person's credit. */
  const replace = useCallback((canvas: HTMLCanvasElement | null) => {
    unsaved.current = false;
    setProblem(null);
    setRequest(null);
    setRunning(null);
    setOpening(null);
    setTuning(null);
    setPicture(canvas ? { canvas, id: ++count.current } : null);
  }, []);
  const mayDiscard = useCallback(async () => !unsaved.current || confirmAction({
    title: "Discard this picture?",
    description: "Your changes are not saved. Save or export the picture first to keep them.",
    confirm: "Discard",
    destructive: true,
  }), []);

  // A picture tapped in the chat. It is asked for until it is open, so nothing is lost if this screen is drawn again.
  const wantedFile = ask?.file;
  useEffect(() => {
    if (!wantedFile) return;
    let stale = false;
    void (async () => {
      try {
        const canvas = await canvasFromBlob(await chatPicture(wantedFile));
        if (stale || !(await mayDiscard()) || stale) return;
        replace(canvas);
      } catch (failure) {
        if (!stale) setProblem(errorText(failure));
      } finally {
        if (!stale) clear(null);
      }
    })();
    return () => { stale = true; };
  }, [wantedFile, clear, mayDiscard, replace]);

  useEffect(() => {
    if (!ask || ask.file) return;
    if (ask.ai) {
      // Tara runs an AI tool on the picture that is open.
      if (picture) setRunning({ ask: ask.ai, n: ++count.current });
      else setProblem("Open or make a picture first, then ask Tara to change it.");
      clear(null);
      return;
    }
    if (ask.steps) {
      // Tara turns the dials on the picture that is open.
      if (picture) setTuning({ steps: ask.steps, n: ++count.current });
      else setProblem("Open or make a picture first, then ask Tara to change it.");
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
      void mayDiscard().then((yes) => { if (yes) replace(null); });
    }
    clear(null);
  }, [ask, clear, mayDiscard, replace, picture]);

  // Designs come back from where they were left, whoever drew last.
  useEffect(() => {
    if (picture) return;
    let here = true;
    designClient.list().then(({ designs }) => { if (here) setRecent([...designs].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 8)); }, () => undefined);
    return () => { here = false; };
  }, [picture]);
  const reopen = (name: string) => {
    replace(canvasOf(1024, 1024));
    setOpening({ name, n: ++count.current });
  };

  const make = async () => {
    setBusy(true);
    setProblem(null);
    try {
      const made = await imagesClient.make(brand && !plain ? inBrand(prompt, brand) : prompt, shape);
      replace(await canvasFromBase64(made.picture, made.format));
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
      const canvas = await canvasFromBlob(file);
      if (await mayDiscard()) replace(canvas);
    } catch {
      setProblem("That file could not be read as a picture.");
    }
  };

  const picker = <input ref={chooser} type="file" accept={FILES} hidden onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; void open(file); }} />;

  const openingNote = wantedFile ? <p role="status" className="flex items-center justify-center gap-2 p-4 text-sm text-muted-foreground"><LoaderCircle className="size-4 animate-spin" aria-hidden="true" />Opening the picture…</p> : null;
  if (picture) {
    return <>
      {picker}
      {openingNote}
      {problem ? <p role="alert" className="px-4 py-2 text-sm text-destructive">{problem}</p> : null}
      <ImageEditor
        key={picture.id}
        bar={bar}
        start={picture.canvas}
        request={request}
        opening={opening}
        running={running}
        tuning={tuning}
        onOpen={() => chooser.current?.click()}
        onExit={() => { void mayDiscard().then((yes) => { if (yes) replace(null); }); }}
        onUnsaved={onUnsaved}
      />
    </>;
  }

  if (openingNote) return <div className="flex min-h-0 flex-1 items-center justify-center"><AppBar slot={bar} crumbs={[{ label: "Images" }]} menu={[]} />{openingNote}</div>;

  const blank = () => {
    const [w, h] = shape.split(":").map(Number) as [number, number];
    const scale = 1600 / Math.max(w, h);
    const canvas = canvasOf(Math.round(w * scale), Math.round(h * scale));
    const draw = context(canvas);
    draw.fillStyle = "#fff";
    draw.fillRect(0, 0, canvas.width, canvas.height);
    replace(canvas);
  };

  return <ScrollArea className="min-h-0 flex-1">
    <section aria-label="Images" className="mx-auto flex w-full max-w-xl flex-col gap-6 p-4 sm:py-10">
      <AppBar slot={bar} crumbs={[{ label: "Images" }]} menu={[
        { label: "Start from a picture…", icon: ImagePlus, onSelect: () => chooser.current?.click() },
      ]} />
      {picker}
      <div className="flex flex-col gap-3">
        <h2 className="text-lg font-medium">Make a picture</h2>
        <Textarea rows={4} maxLength={2000} value={prompt} onChange={(event) => setPrompt(event.target.value)} placeholder="Describe the picture: subject, style, mood" aria-label="Describe the picture" />
        <div className="flex flex-wrap gap-1" role="group" aria-label="Shape">
          {SHAPES.map((value) => <Button key={value} type="button" variant={value === shape ? "secondary" : "ghost"} aria-pressed={value === shape} className="h-10 px-3 tabular-nums" onClick={() => setShape(value)}>{value}</Button>)}
        </div>
        {brand ? <Button type="button" variant={plain ? "outline" : "secondary"} aria-pressed={!plain} className="h-10 w-fit" onClick={() => setPlain(!plain)}>
          {plain ? null : <Check aria-hidden="true" />}{brand.kit} colours
          {brand.colors.slice(0, 5).map((colour) => <span key={colour} aria-hidden="true" className="size-3.5 rounded-full border" style={{ backgroundColor: colour }} />)}
        </Button> : null}
        <Button type="button" variant="accent" className="h-11" disabled={busy || prompt.trim().length < 3} onClick={() => void make()}>
          <Sparkles aria-hidden="true" />{busy ? "Making…" : "Make with AI"}
        </Button>
        <span className="text-xs text-muted-foreground">Uses your credit.</span>
        {problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : null}
      </div>
      <div className="border-t pt-6"><AssetsPanel onKits={setKits} /></div>
      <div className="flex flex-col gap-3 border-t pt-6">
        <h2 className="text-sm font-medium">Or start free</h2>
        <div className="grid gap-2 sm:grid-cols-2">
          <Button type="button" variant="outline" className="h-11" disabled={busy} onClick={() => chooser.current?.click()}><ImagePlus aria-hidden="true" />Open a picture</Button>
          <Button type="button" variant="outline" className="h-11" disabled={busy} onClick={blank}><Square aria-hidden="true" />Blank canvas, {shape}</Button>
        </div>
        <span className="text-xs text-muted-foreground">Painting, text, shapes, cropping and colour run in your browser and cost nothing.</span>
      </div>
      {recent.length ? <div className="flex flex-col gap-3 border-t pt-6">
        <h2 className="text-sm font-medium">Recent designs</h2>
        <ul className="grid gap-1 sm:grid-cols-2">
          {recent.map((item) => <li key={item.name}><Button type="button" variant="ghost" className="h-11 w-full justify-start" onClick={() => reopen(item.name)}><Shapes aria-hidden="true" /><span className="truncate">{item.name}</span></Button></li>)}
        </ul>
      </div> : null}
    </section>
  </ScrollArea>;
}
