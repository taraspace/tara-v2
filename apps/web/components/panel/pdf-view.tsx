"use client";

/** A PDF read in the browser with PDF.js: the pages one under another at the panel's full width, with selectable text,
 * and a small floating bar for the page and zoom. Only pages near the screen are drawn, so a textbook stays light.
 * The legacy build keeps older phones working. */
import "pdfjs-dist/legacy/web/pdf_viewer.css";

import { getDocument, GlobalWorkerOptions, TextLayer, type PDFDocumentProxy } from "pdfjs-dist/legacy/build/pdf.mjs";
import { memo, useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { Minus, Plus } from "lucide-react";

import { Button } from "@tara/ui/ui/button";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { PageLines, PageLoading } from "@/components/panel/space-loading";

GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/legacy/build/pdf.worker.min.mjs", import.meta.url).toString();

/** Decoders for scanned pages, and fonts a file did not bring (copied to `public/` by `next.config.ts`). */
const ASSETS = { wasmUrl: "/pdfjs/wasm/", cMapUrl: "/pdfjs/cmaps/", cMapPacked: true, standardFontDataUrl: "/pdfjs/standard_fonts/" };
const ZOOMS = [1, 1.5, 2, 3];

type Props = { url: string; name: string; onPage: (page: number, pages: number) => void };

export default function PdfView({ url, name, onPage }: Props) {
  const [pdf, setPdf] = useState<PDFDocumentProxy>();
  /** Height over width of the first page: the room kept for a page not drawn yet. */
  const [shape, setShape] = useState(1.414);
  const [page, setPage] = useState(1);
  const [zoom, setZoom] = useState(0);
  const [width, setWidth] = useState(0);
  const [problem, setProblem] = useState<string | null>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const sheets = useRef<HTMLDivElement>(null);
  const shown = useRef(1);

  useEffect(() => {
    const task = getDocument({ url, ...ASSETS });
    let stale = false;
    task.promise.then(async (found) => {
      const first = (await found.getPage(1)).getViewport({ scale: 1 });
      if (stale) return;
      setShape(first.height / first.width);
      setPdf(found);
    }).catch(() => { if (!stale) setProblem("This PDF could not be opened. It may be damaged or need a password."); });
    return () => { stale = true; void task.destroy(); };
  }, [url]);

  useEffect(() => {
    if (!viewport.current) return;
    // The first measure counts at once; while the panel is being dragged, wait for it to settle.
    let timer: ReturnType<typeof setTimeout> | undefined;
    let measured = false;
    const watch = new ResizeObserver(([entry]) => {
      const next = Math.floor(entry.contentRect.width);
      clearTimeout(timer);
      timer = setTimeout(() => setWidth(next), measured ? 150 : 0);
      measured = true;
    });
    watch.observe(viewport.current);
    return () => { clearTimeout(timer); watch.disconnect(); };
  }, []);

  const pages = pdf?.numPages ?? 0;
  // Told once the scrolling rests: what listens (the chat) need not redraw for every page that goes by.
  useEffect(() => {
    if (!pages) return;
    const timer = setTimeout(() => onPage(page, pages), 250);
    return () => clearTimeout(timer);
  }, [page, pages, onPage]);

  const go = useCallback((to: number) => {
    const sheet = sheets.current?.children[to - 1] as HTMLElement | undefined;
    if (sheet) viewport.current?.scrollTo({ top: sheet.offsetTop });
  }, []);
  // A new width or zoom moves every page: stay on the one being read.
  useEffect(() => { go(shown.current); }, [width, zoom, go]);

  /** The page crossing the upper third of the screen is the one being read. Looked for once a frame at most. */
  const frame = useRef(0);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  const follow = () => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(locate);
  };
  const locate = () => {
    const area = viewport.current;
    const all = sheets.current?.children;
    if (!area || !all) return;
    const line = area.scrollTop + area.clientHeight / 3;
    // A textbook has thousands of pages: halve the way there.
    let at = 0;
    let past = all.length;
    while (past - at > 1) {
      const middle = (at + past) >> 1;
      if ((all[middle] as HTMLElement).offsetTop <= line) at = middle;
      else past = middle;
    }
    shown.current = at + 1;
    setPage(at + 1);
  };

  const sheet = Math.floor(width * ZOOMS[zoom]);
  return <div className="relative flex min-h-0 flex-1 flex-col">
    {problem ? <p role="alert" className="px-3 py-2 text-sm text-destructive">{problem}</p> : null}
    {!pdf && !problem ? <PageLoading /> : null}
    <ScrollArea className={pdf ? "flex-1" : "h-0"} orientation="both" viewportRef={viewport} viewportProps={{ onScroll: follow, tabIndex: 0, "aria-label": name }}>
      <div ref={sheets} className="relative space-y-2 pb-16">
        {pdf && sheet ? Array.from({ length: pages }, (_, at) => <Sheet key={at} pdf={pdf} number={at + 1} width={sheet} shape={shape} name={name} />) : null}
      </div>
    </ScrollArea>
    {pages ? <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center px-2">
      <div className="pointer-events-auto flex items-center gap-1 rounded-full border border-border bg-popover/90 px-1.5 py-1 text-xs text-popover-foreground shadow-lg backdrop-blur">
        <input key={page} aria-label="Page" inputMode="numeric" defaultValue={page}
          className="h-7 w-10 rounded-full bg-transparent text-center outline-none focus-visible:ring-2 focus-visible:ring-ring"
          onKeyDown={(event) => { if (event.key === "Enter") go(Math.min(Math.max(Number.parseInt(event.currentTarget.value, 10) || page, 1), pages)); }} />
        <span className="pr-1 whitespace-nowrap text-muted-foreground">of {pages}</span>
        <Button type="button" size="icon-xs" variant="ghost" aria-label="Zoom out" disabled={zoom === 0} onClick={() => setZoom(zoom - 1)}><Minus aria-hidden="true" /></Button>
        <Button type="button" size="icon-xs" variant="ghost" aria-label="Zoom in" disabled={zoom === ZOOMS.length - 1} onClick={() => setZoom(zoom + 1)}><Plus aria-hidden="true" /></Button>
      </div>
    </div> : null}
  </div>;
}

/** One page: an empty sheet until it comes near the screen, and emptied again once it is far, to give the memory back.
 * A new width is drawn aside and swapped in, so the old picture stays (stretched) until the sharp one is ready. */
const Sheet = memo(function Sheet({ pdf, number, width, shape, name }: { pdf: PDFDocumentProxy; number: number; width: number; shape: number; name: string }) {
  const [near, setNear] = useState(false);
  const [own, setOwn] = useState(shape);
  const [done, setDone] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const words = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!box.current) return;
    // Two screens ahead, so a page is usually drawn before it is reached.
    const watch = new IntersectionObserver(([entry]) => {
      setNear(entry.isIntersecting);
      if (!entry.isIntersecting) setDone(false);
    }, { rootMargin: "1600px 0px" });
    watch.observe(box.current);
    return () => watch.disconnect();
  }, []);

  useEffect(() => {
    const drawn = canvas.current;
    const layer = words.current;
    if (!drawn || !layer) return;
    if (!near) {
      drawn.width = drawn.height = 0;
      layer.replaceChildren();
      return;
    }
    let stale = false;
    let stop = () => {};
    void (async () => {
      const found = await pdf.getPage(number);
      if (stale) return;
      const natural = found.getViewport({ scale: 1 });
      setOwn(natural.height / natural.width);
      const scale = width / natural.width;
      const viewport = found.getViewport({ scale });
      const density = Math.min(window.devicePixelRatio || 1, 2);
      const aside = document.createElement("canvas");
      aside.width = Math.floor(viewport.width * density);
      aside.height = Math.floor(viewport.height * density);
      const drawing = found.render({ canvas: aside, viewport, transform: density === 1 ? undefined : [density, 0, 0, density, 0, 0] });
      stop = () => drawing.cancel();
      await drawing.promise;
      if (stale) return;
      drawn.width = aside.width;
      drawn.height = aside.height;
      drawn.getContext("2d")?.drawImage(aside, 0, 0);
      setDone(true);
      // The words to select come after the picture, so they never hold it back.
      layer.replaceChildren();
      layer.parentElement!.style.setProperty("--total-scale-factor", String(scale));
      const text = new TextLayer({ textContentSource: found.streamTextContent(), container: layer, viewport });
      stop = () => text.cancel();
      await text.render();
    })().catch(() => { /* Cancelled by a scroll or zoom; the next pass draws it. */ });
    return () => { stale = true; stop(); };
  }, [near, pdf, number, width]);

  return <div ref={box} className="relative mx-auto bg-white shadow-sm" style={{ width, height: Math.floor(width * own), "--scale-round-x": "1px", "--scale-round-y": "1px" } as CSSProperties}>
    <canvas ref={canvas} role="img" aria-label={`${name}, page ${number}`} className="block size-full" />
    <div ref={words} className="textLayer" />
    {done ? null : <PageLines />}
  </div>;
});
