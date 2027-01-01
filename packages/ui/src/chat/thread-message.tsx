"use client";

import { callWords, isMoved, seconds, type ChatMessage, type ChatToolCall, type LiveParts, type ReplyParts, type ThreadStyle } from "@tara/sdk";
import { ChevronRight, FileText } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";

import { Elapsed } from "./elapsed";
import { Message, MessageContent, MessageResponse } from "./message";
import { MessageActions } from "./message-actions";
import { useChatHost } from "./host";
import { cn } from "../utils";

// How a thread is drawn under a style. The chat and its preview in Settings both draw with these.

export const THREAD_SPACING: Record<ThreadStyle["spacing"], string> = { compact: "gap-3", normal: "gap-6", roomy: "gap-10" };
export const THREAD_WIDTH: Record<ThreadStyle["width"], string> = { normal: "max-w-2xl", wide: "max-w-5xl" };
// One reply may take several messages (it speaks, uses a tool, speaks again). They stay together: this takes back
// most of the space between messages.
export const THREAD_CONTINUES: Record<ThreadStyle["spacing"], string> = { compact: "-mt-1", normal: "-mt-4", roomy: "-mt-7" };
const TEXT_SIZE: Record<ThreadStyle["textSize"], string> = { s: "text-[13px]", m: "text-sm", l: "text-base" };

const USER: Record<ThreadStyle["userStyle"], string> = {
  pill: "max-w-[85%] px-4 py-3",
  plain: "max-w-[85%] bg-transparent px-0 py-1 font-semibold text-foreground",
  wash: "max-w-[85%] bg-muted px-4 py-2.5 text-foreground",
  rail: "max-w-[88%] rounded-r-none border-r-[3px] border-accent bg-muted/40 py-1.5 pr-3 pl-3 text-muted-foreground",
  bar: "max-w-[85%] rounded-none border-r-[3px] border-accent bg-transparent py-1 pr-2.5 pl-0 text-foreground",
};

/** Markdown brings its own text colour; on the filled bubble it must be the one that reads on that fill. */
const ON_ACCENT = "text-accent-foreground! prose-headings:text-inherit prose-strong:text-inherit prose-a:text-inherit";

/** Notes the app adds for Tara (which code project an @ named) are hers to read, not the person's to see again. */
const TARA_NOTE = /\n*\(@[^\n]* is the code project "[^\n]*" projectId [\w-]+: work in its files with the code file tools\)/g;

/** The line that names an uploaded file for Tara (`withUploads`), and a table's first lines under it; a person sees the file, not the lines. */
const FILE_LINE = /^\[Attached file: ([^\[\]\n]*), (\d+) bytes, id ([\w-]{36})\](?:\n\[First lines: [^\n]*\])?$/gm;
/** A short text file whose words went into the message (`withFiles`): its name, then a fence marked with its ending. */
const PASTED = /(?:^|\n\n)([^\n`]{1,120})\n(`{3,})([^\n`]*)\n([\s\S]*?)\n\2(?=\n\n|$)/g;

/** A file that went with a message: kept by the core (`id`), or its words in the message itself (`text`). */
export type SentFile = { name: string; id?: string; size?: number; text?: string };

/** A sent message as its person sees it: their words, and the files that went with them. */
export function sentParts(text: string) {
  const files: SentFile[] = [];
  const words = text
    .replace(PASTED, (whole, name: string, _fence, ending: string, body: string) => {
      // Someone's own code block under a line of words stays as they wrote it.
      if (name.includes(".") ? name.split(".").pop() !== ending : ending || /\s/.test(name)) return whole;
      files.push({ name, text: body });
      return "";
    })
    .replace(FILE_LINE, (_line, name: string, size: string, id: string) => {
      files.push({ name, size: Number(size), id });
      return "";
    });
  return { files, words: words.replace(TARA_NOTE, "").trim() };
}

export function Bubble({ role, text: raw, images, isStreaming, still, look }: { role: "user" | "assistant"; text: string; images?: string[]; isStreaming?: boolean; /** No more words are coming to the screen: no caret. */ still?: boolean; look: ThreadStyle }) {
  const size = TEXT_SIZE[look.textSize];
  const { pictureSrc, openPicture, openFile } = useChatHost();
  const { files, words: text } = role === "user" ? sentParts(raw) : { files: [], words: raw };
  // No entrance animation on saved bubbles: it would replay for the whole history on every reload.
  // New sends appear through the optimistic update; streaming has its own caret.
  const words = text ? <Message from={role} className={role === "assistant" || isStreaming ? "justify-start" : "justify-end"}>
    <MessageContent from={role} className={cn(role === "user" ? USER[look.userStyle] : "w-full max-w-full border-0 bg-transparent px-0 py-1 shadow-none ring-0", size)}>
      <MessageResponse isStreaming={isStreaming} className={cn(size, role === "user" && look.userStyle === "pill" && ON_ACCENT)}>{text}</MessageResponse>
      {isStreaming && !still ? <span aria-hidden="true" className="tara-ai-caret ml-1 inline-block h-4 w-2 translate-y-0.5 rounded-[1px] bg-foreground" /> : null}
    </MessageContent>
  </Message> : null;
  if (!images?.length && !files.length) return words;
  return <div className="flex flex-col items-end gap-2">
    {files.length ? <ul className="flex flex-wrap justify-end gap-2" aria-label="Files">
      {files.map((file, at) => {
        const chip = <><FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" /><span className="min-w-0 truncate" title={file.name}>{file.name}</span></>;
        const box = "flex max-w-64 items-center gap-2 rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs text-foreground";
        return <li key={at} className="min-w-0">{openFile
          ? <button type="button" aria-label={`Open ${file.name}`} onClick={() => openFile(file)} className={cn(box, "outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-10")}>{chip}</button>
          : <span className={box}>{chip}</span>}</li>;
      })}
    </ul> : null}
    {images?.length ? <ul className="flex flex-wrap justify-end gap-2" aria-label="Pictures">
      {images.map((image, at) => {
        const picture = <img src={pictureSrc(image)} alt={`Picture ${at + 1}`} className="max-h-56 max-w-56 rounded-xl border border-border object-contain" />;
        return <li key={at}>{openPicture
          ? <button type="button" aria-label={`Open picture ${at + 1}`} onClick={() => openPicture(image)} className="block rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring">{picture}</button>
          : picture}</li>;
      })}
    </ul> : null}
    {words}
  </div>;
}

export function Reasoning({ text, open, label }: { text: string; open: boolean; label: string }) {
  return <details open={open} className="text-sm text-muted-foreground">
    <summary className="w-fit cursor-pointer rounded select-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">{label}</summary>
    <p className="mt-1.5 border-l-2 border-border pl-3 text-[13px] leading-relaxed break-words whitespace-pre-wrap">{text}</p>
  </details>;
}

const STEP_STATE: Record<LiveParts["steps"][number]["state"], string> = { running: "", done: " ✓", failed: " · failed" };

/** A call that takes longer than this may be moved to the background. */
const SLOW_MS = 5_000;

/** One call being run: what it is doing, for how long, and what it was given when opened. */
function Step({ step, turn }: { step: LiveParts["steps"][number]; turn?: string }) {
  const { toBackground } = useChatHost();
  const [slow, setSlow] = useState(false);
  const [asked, setAsked] = useState<"no" | "yes" | string>("no");
  const running = step.state === "running";
  useEffect(() => {
    if (!running) return;
    const timer = setTimeout(() => setSlow(true), Math.max(0, SLOW_MS - (step.since ? Date.now() - step.since : 0)));
    return () => clearTimeout(timer);
  }, [running, step.since]);
  const move = () => {
    if (!toBackground || !turn) return;
    setAsked("yes");
    toBackground(turn, step.call).catch((problem: unknown) => setAsked(problem instanceof Error ? problem.message : "That could not be moved."));
  };
  return <li className={cn("tara-ai-tool-row", step.state === "failed" && "text-destructive")}>
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <details className="min-w-0 max-w-full flex-1 basis-64">
        <summary className="flex cursor-pointer list-none items-baseline gap-1.5 rounded py-0.5 outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-10 pointer-coarse:items-center [&::-webkit-details-marker]:hidden">
          <span className={cn("shrink-0", running && "text-foreground")}>{step.label}{step.moved ? " · in the background" : STEP_STATE[step.state]}</span>
          {step.detail ? <span className="min-w-0 truncate font-mono text-[11px] opacity-80">{step.detail}</span> : null}
          {running ? <Elapsed since={step.since} /> : null}
        </summary>
        <pre className="mt-1 max-h-40 overflow-auto rounded-md bg-muted/40 p-2 break-words whitespace-pre-wrap">{step.arguments ?? "{}"}</pre>
      </details>
      {running && slow && turn && toBackground ? <button type="button" disabled={asked === "yes"} onClick={move} title="Tara carries on without it, and reads the result when it ends" className="inline-flex min-h-7 shrink-0 items-center rounded-pill border border-border px-2.5 text-xs text-foreground outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60 pointer-coarse:min-h-10">{asked === "yes" ? "Moving…" : "Run in background"}</button> : null}
    </div>
    {asked !== "no" && asked !== "yes" ? <p role="alert" className="text-destructive">{asked}</p> : null}
  </li>;
}

/** The reply being made, as `liveParts` says to show it under the person's style. The working line is `ThinkingStatus`. */
export function LiveReply({ parts, look, turn, still }: { parts: LiveParts; look: ThreadStyle; /** The reply, where its calls may go to the background. */ turn?: string; /** It is being stopped. */ still?: boolean }) {
  return <>
    {parts.reasoning ? <Reasoning text={parts.reasoning.text} open={parts.reasoning.open} label={parts.text ? "Thought" : "Thinking…"} /> : null}
    {parts.steps.length ? <ul className="space-y-0.5 text-xs text-muted-foreground" aria-label="Steps so far">
      {parts.steps.map((step) => <Step key={step.call} step={step} turn={turn} />)}
    </ul> : null}
    {parts.text ? <Bubble role="assistant" text={parts.text} isStreaming still={still} look={look} /> : null}
  </>;
}

/** One tool call's arguments and result. A cut call can be read whole when the app can fetch it. */
function CallBody({ turn, call }: { turn: string; call: ChatToolCall }) {
  const { fullCall } = useChatHost();
  const [whole, setWhole] = useState<ChatToolCall | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const shown = whole ?? call;
  const load = () => {
    if (!fullCall) return;
    setLoading(true);
    setFailed(false);
    fullCall(turn, call.id).then(
      (full) => { setWhole(full); setLoading(false); },
      () => { setFailed(true); setLoading(false); },
    );
  };
  const copy = () => {
    const text = shown.result === undefined ? shown.arguments : `${shown.arguments}\n\n${shown.result}`;
    void navigator.clipboard?.writeText(text);
  };
  return <>
    <pre className="mt-1.5 max-h-40 overflow-auto break-words whitespace-pre-wrap">{shown.arguments}</pre>
    {shown.result === undefined ? null : <pre className="mt-1.5 max-h-40 overflow-auto border-t border-border pt-1.5 break-words whitespace-pre-wrap">{shown.result}</pre>}
    {call.cut && !whole ? <div className="mt-1 flex flex-wrap items-center gap-2 text-muted-foreground">
      {fullCall ? <button type="button" onClick={load} disabled={loading} className="inline-flex min-h-10 items-center rounded-md px-2 text-xs text-foreground underline underline-offset-2 hover:bg-muted disabled:opacity-60">{loading ? "Loading the full call…" : "View full call"}</button> : <span>Only the start is shown.</span>}
      {failed ? <span role="alert" className="text-destructive">Could not load the full call.</span> : null}
    </div> : null}
    {whole ? <div className="mt-1 flex flex-wrap items-center gap-2 text-muted-foreground">
      <span>Whole call</span>
      <button type="button" onClick={copy} className="inline-flex min-h-10 items-center rounded-md px-2 text-xs text-foreground underline underline-offset-2 hover:bg-muted">Copy</button>
    </div> : null}
  </>;
}

function Tools({ tools, turn }: { tools: NonNullable<ReplyParts["tools"]>; turn: string }) {
  if (!tools.calls) return <p className="tara-ai-tool-row text-xs text-muted-foreground">Used {tools.names.join(", ")}</p>;
  return <ToolCalls calls={tools.calls} turn={turn} />;
}

/** `open` shows what each was given and gave back without a press. */
export function ToolCalls({ calls, turn, open }: { calls: ChatToolCall[]; turn: string; open?: boolean }) {
  return <ul className="space-y-1" aria-label="Tool calls">
    {calls.map((call) => {
      const { label, detail } = callWords(call.name, call.arguments);
      const moved = isMoved(call.result);
      return <li key={call.id}>
      <details open={open} className="tara-ai-tool-row rounded-lg border border-border bg-muted/30 px-3 py-1.5 text-xs">
        <summary className="cursor-pointer truncate text-muted-foreground" title={detail}>
          {label}
          {moved ? " · moved to the background" : null}
          {call.ok === false ? <span className="text-destructive"> · failed</span> : null}
          {!moved && call.started_at && call.finished_at ? ` · ${seconds(Date.parse(call.finished_at) - Date.parse(call.started_at))}` : null}
          {detail ? <span className="font-mono text-[11px] opacity-80"> · {detail}</span> : null}
        </summary>
        <CallBody turn={turn} call={call} />
      </details>
    </li>; })}
  </ul>;
}

const reasoningLabel = (ms?: number) => (ms ? `Thought for ${seconds(ms)}` : "Reasoning");

/** Everything a reply did on the way, under one line. */
function Work({ work, turn, look }: { work: NonNullable<ReplyParts["work"]>; turn: string; look: ThreadStyle }) {
  return <details className="group/work text-sm text-muted-foreground">
    <summary className="flex w-fit cursor-pointer list-none items-center gap-1.5 rounded py-1 tabular-nums select-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none pointer-coarse:min-h-10 [&::-webkit-details-marker]:hidden">
      {work.label}
      <ChevronRight className="size-4 shrink-0 group-open/work:rotate-90" aria-hidden="true" />
    </summary>
    <div className="mt-1.5 flex flex-col gap-2 border-l-2 border-border pl-3">
      {work.steps.map((step) => <div key={step.id} className="flex flex-col gap-1.5">
        {step.reasoning ? <Reasoning text={step.reasoning.text} open={step.reasoning.open} label={reasoningLabel(step.reasoning.ms)} /> : null}
        {step.text ? <Bubble role="assistant" text={step.text} look={look} /> : null}
        {step.tools ? <Tools tools={step.tools} turn={turn} /> : null}
      </div>)}
    </div>
  </details>;
}

/** One message of a thread. `continues` when it carries on the reply above it. `children` are what no style hides (artifacts, questions) and the subagent list. */
export function ThreadMessage({ message, parts, look, continues, children }: { message: ChatMessage; parts: ReplyParts; look: ThreadStyle; continues?: boolean; children?: ReactNode }) {
  const user = message.role === "user";
  const meta = parts.meta.length ? <p className={cn("text-xs text-muted-foreground tabular-nums", user && "text-right")}>{parts.meta.join(" · ")}</p> : null;
  const actions = parts.said ? <MessageActions text={parts.said} copy={parts.copy} speak={parts.speak} /> : null;
  return <div className={cn("flex flex-col gap-2 empty:hidden", continues && THREAD_CONTINUES[look.spacing])}>
    {parts.reasoning ? <Reasoning text={parts.reasoning.text} open={parts.reasoning.open} label={reasoningLabel(parts.reasoning.ms)} /> : null}
    {parts.work ? <Work work={parts.work} turn={message.turn} look={look} /> : null}
    {(message.text && !parts.textFolded) || message.images?.length ? <Bubble role={message.role} text={parts.textFolded ? "" : message.text} images={message.images} look={look} /> : null}
    {parts.tools ? <Tools tools={parts.tools} turn={message.turn} /> : null}
    {children}
    {actions || meta ? <div className={cn("flex flex-wrap items-center gap-x-3 gap-y-1", user && "justify-end")}>{actions}{meta}</div> : null}
  </div>;
}
