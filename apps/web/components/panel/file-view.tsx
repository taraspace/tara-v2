"use client";

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { Download, FileText, X } from "lucide-react";
import type { SentFile } from "@tara/ui/chat/thread-message";

import { Button } from "@tara/ui/ui/button";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { PageLoading } from "@/components/panel/space-loading";
import { readAttachment } from "@/lib/chat/attachments";
import { MAX_COLUMNS, readCsv, readXlsx, type Sheet } from "@/lib/chat/table";
import { fileSize, sniff } from "@/lib/spaces/client";
import { usePanelStore } from "@/stores/panel-store";

const PdfView = dynamic(() => import("@/components/panel/pdf-view"), { ssr: false, loading: () => <PageLoading /> });

/** As much of a text file as is fetched to be looked at. */
const TEXT_PART = 2_000_000;
/** A workbook or a PDF has to be whole to be read; a bigger one is only downloaded. */
const WHOLE = 30 * 1024 ** 2;

type Shown = { kind: "sheets"; sheets: Sheet[]; part: boolean } | { kind: "text"; text: string; part: boolean } | { kind: "pdf"; url: string } | { kind: "picture"; url: string } | { kind: "none"; why: string };

async function open(file: SentFile): Promise<Shown> {
  const name = file.name.toLowerCase();
  const table = /\.(csv|tsv)$/.test(name);
  if (file.text !== undefined) return table ? { kind: "sheets", sheets: [readCsv(file.text)], part: false } : { kind: "text", text: file.text, part: false };
  const whole = /\.(xlsx|xlsm|pdf|png|jpe?g|gif|webp)$/.test(name);
  if (whole && file.size! > WHOLE) return { kind: "none", why: "This file is too big to show here." };
  const part = !whole && file.size! > TEXT_PART;
  const bytes = new Uint8Array(await (await readAttachment(file.id!, part ? TEXT_PART : undefined)).arrayBuffer());
  if (/\.(xlsx|xlsm)$/.test(name)) {
    return readXlsx(bytes).then((sheets): Shown => ({ kind: "sheets", sheets, part: false }), (): Shown => ({ kind: "none", why: "This workbook could not be shown. It may have a password." }));
  }
  const type = sniff(bytes.subarray(0, 16));
  if (type === "application/pdf" || type.startsWith("image/")) {
    return whole ? { kind: type === "application/pdf" ? "pdf" as const : "picture" as const, url: URL.createObjectURL(new Blob([bytes], { type })) } : { kind: "none", why: "This kind of file has no preview here." };
  }
  // A cut may fall inside a letter, so the end is not held against the file.
  const text = new TextDecoder().decode(bytes);
  if (bytes.includes(0) || text.slice(0, -1).includes("\ufffd")) return { kind: "none", why: "This kind of file has no preview here." };
  return table ? { kind: "sheets", sheets: [readCsv(text)], part } : { kind: "text", text, part };
}

function Table({ sheet, part }: { sheet: Sheet; part: boolean }) {
  const [head = [], ...body] = sheet.rows;
  const wide = Math.max(0, ...sheet.rows.map((row) => row.length));
  const columns = Array.from({ length: wide }, (_, at) => at);
  if (!wide) return <p className="p-4 text-sm text-muted-foreground">This sheet is empty.</p>;
  const number = (cell: string | undefined) => !!cell && !Number.isNaN(Number(cell));
  return <div className="flex min-h-0 flex-1 flex-col">
    <ScrollArea className="min-h-0 flex-1" orientation="both">
      <table className="w-max min-w-full border-separate border-spacing-0 text-xs tabular-nums">
        <thead><tr>
          <th scope="col" className="sticky top-0 w-10 border-b border-border bg-background px-3 py-2 text-right font-normal text-muted-foreground"><span className="sr-only">Row</span></th>
          {columns.map((at) => <th key={at} scope="col" className={`sticky top-0 border-b border-border bg-background px-3 py-2 font-medium ${number(body[0]?.[at]) ? "text-right" : "text-left"}`}>{head[at]}</th>)}
        </tr></thead>
        <tbody>{body.map((row, line) => <tr key={line} className="hover:bg-muted/50">
          <td className="w-10 border-b border-border/50 px-3 py-1.5 text-right text-muted-foreground select-none">{line + 1}</td>
          {columns.map((at) => <td key={at} title={(row[at]?.length ?? 0) > 60 ? row[at] : undefined} className={`max-w-80 truncate border-b border-border/50 px-3 py-1.5 ${number(row[at]) ? "text-right" : "text-left"}`}>{row[at]}</td>)}
        </tr>)}</tbody>
      </table>
    </ScrollArea>
    <p className="shrink-0 border-t border-border px-3 py-2 text-xs text-muted-foreground tabular-nums">
      {part || sheet.total > sheet.rows.length ? `The first ${body.length} rows. Download the file to see the rest.` : `${body.length} ${body.length === 1 ? "row" : "rows"}`}
      {wide >= MAX_COLUMNS ? ` The first ${MAX_COLUMNS} columns are shown.` : ""}
    </p>
  </div>;
}

function Content({ file }: { file: SentFile }) {
  const [shown, setShown] = useState<Shown | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  const [tab, setTab] = useState(0);
  useEffect(() => {
    let stale = false;
    let url: string | undefined;
    open(file).then((next) => {
      if ("url" in next) url = next.url;
      if (!stale) setShown(next); else if (url) URL.revokeObjectURL(url);
    }, (error: unknown) => { if (!stale) setProblem(error instanceof Error ? error.message : "This file could not be read."); });
    return () => { stale = true; if (url) URL.revokeObjectURL(url); };
  }, [file, tries]);

  if (problem) return <div role="alert" className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
    <p className="text-sm text-muted-foreground">{problem}</p>
    <Button type="button" variant="outline" className="h-10" onClick={() => { setProblem(null); setTries(tries + 1); }}>Try again</Button>
  </div>;
  if (!shown) return <div className="flex flex-1 flex-col gap-3 p-4" role="status" aria-label="Opening the file">
    {["w-3/4", "w-full", "w-1/2"].map((width) => <span key={width} className={`h-4 rounded bg-muted motion-safe:animate-pulse ${width}`} />)}
  </div>;
  if (shown.kind === "pdf") return <PdfView url={shown.url} name={file.name} onPage={() => {}} />;
  // eslint-disable-next-line @next/next/no-img-element
  if (shown.kind === "picture") return <div className="flex min-h-0 flex-1 items-center justify-center p-4"><img src={shown.url} alt={file.name} className="max-h-full max-w-full object-contain" /></div>;
  if (shown.kind === "none") return <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
    <FileText className="size-8 text-muted-foreground" aria-hidden="true" />
    <p className="text-sm text-muted-foreground">{shown.why}</p>
  </div>;
  if (shown.kind === "text") return <ScrollArea className="min-h-0 flex-1">
    <pre className="p-4 font-mono text-xs leading-relaxed break-words whitespace-pre-wrap">{shown.text}</pre>
    {shown.part ? <p className="px-4 pb-4 text-xs text-muted-foreground">Only the start is shown. Download the file to see the rest.</p> : null}
  </ScrollArea>;
  const sheet = shown.sheets[tab];
  return <>
    {shown.sheets.length > 1 ? <div role="group" aria-label="Sheets" className="flex shrink-0 flex-wrap gap-1 border-b border-border px-2 py-1.5">
      {shown.sheets.map((other, at) => <Button key={at} type="button" size="sm" variant={at === tab ? "secondary" : "ghost"} aria-pressed={at === tab} className="pointer-coarse:h-10" onClick={() => setTab(at)}>{other.name}</Button>)}
    </div> : null}
    {sheet ? <Table key={tab} sheet={sheet} part={shown.part} /> : <p className="p-4 text-sm text-muted-foreground">This workbook has no sheets.</p>}
  </>;
}

/** A file that went with a message, over whatever app is open in Orbit. */
export function FileView() {
  const file = usePanelStore((state) => state.file);
  const showFile = usePanelStore((state) => state.showFile);
  const [failed, setFailed] = useState<string | null>(null);
  if (!file) return null;
  const download = async () => {
    setFailed(null);
    try {
      const url = URL.createObjectURL(file.text !== undefined ? new Blob([file.text]) : await (await readAttachment(file.id!)).blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = file.name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (error) {
      setFailed(error instanceof Error ? error.message : "The file could not be downloaded.");
    }
  };
  return <section aria-label={file.name} className="flex min-h-0 flex-1 flex-col motion-safe:animate-in motion-safe:duration-150 motion-safe:fade-in">
    <header className="flex min-h-12 shrink-0 items-center gap-1 border-b border-border px-1.5 py-1">
      <h3 className="min-w-0 flex-1 truncate px-2 text-sm font-medium" title={file.name}>{file.name}</h3>
      {file.size ? <span className="shrink-0 px-1 text-xs text-muted-foreground tabular-nums">{fileSize(file.size)}</span> : null}
      <Button type="button" variant="ghost" size="icon-sm" className="pointer-coarse:size-10" aria-label="Download" title="Download" onClick={() => void download()}><Download aria-hidden="true" /></Button>
      <Button type="button" variant="ghost" size="icon-sm" className="pointer-coarse:size-10" aria-label="Close file" title="Close" onClick={() => showFile(null)}><X aria-hidden="true" /></Button>
    </header>
    {failed ? <p role="alert" className="border-b border-border px-3 py-2 text-xs text-destructive">{failed}</p> : null}
    <Content key={file.id ?? `${file.name}:${file.text?.length}`} file={file} />
  </section>;
}
