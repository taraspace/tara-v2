"use client";

import { Fragment, useState } from "react";
import type { ChatAsk, ChatReply } from "@tara/sdk";

import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { ScrollArea } from "../ui/scroll-area";

const outcome = { answered: "You answered", allowed: "You allowed it", denied: "You did not allow it", missed: "Not answered, so nothing was done" };
/** Calls Tara makes in the browser tab the message came from (the web runs them), and what each is called. */
const BROWSER_TOOLS: Record<string, string | undefined> = { local_gpu: "graphics card", local_ai: "on-device AI", local_js: "JavaScript" };
/** A value longer than this is cut in the rows; the raw JSON behind "Show details" has all of it. */
const ROW_CHARS = 160;

/** "create_server" or "servers.create_server" -> "Create server". The internal namespace is not shown. */
export function friendlyTool(name: string): string {
  const action = (name.split(/__|\./).pop() ?? name).replace(/^local_/, "");
  const words = action.split("_").filter(Boolean).join(" ");
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : name;
}

/** "server_name" -> "Server name". */
function labelOf(key: string): string {
  const words = key.replace(/_/g, " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : key;
}

/** One argument as a short line: text as it is (cut), other values as compact JSON. */
function rowText(value: unknown): string {
  if (value === null || value === undefined) return "none";
  if (typeof value === "string") return value.length > ROW_CHARS ? `${value.slice(0, ROW_CHARS)}… (${value.length.toLocaleString()} characters)` : value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  const json = JSON.stringify(value) ?? "";
  return json.length > ROW_CHARS ? `${json.slice(0, ROW_CHARS)}…` : json;
}

/** The arguments as labelled rows, so a person can read what they are saying yes to. */
function ArgumentRows({ value }: { value: unknown }) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return <p className="text-xs break-words whitespace-pre-wrap">{rowText(value)}</p>;
  const entries = Object.entries(value as Record<string, unknown>);
  if (!entries.length) return <p className="text-xs text-muted-foreground">No details</p>;
  return <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-xs">
    {entries.map(([key, item]) => <Fragment key={key}>
      <dt className="text-muted-foreground">{labelOf(key)}</dt>
      <dd className="min-w-0 break-words whitespace-pre-wrap">{rowText(item)}</dd>
    </Fragment>)}
  </dl>;
}

/** Readable rows first; the exact JSON the core will get sits behind "Show details". */
export function CallDetails({ args }: { args: unknown }) {
  return <div className="space-y-2">
    <ArgumentRows value={args} />
    <details className="text-xs text-muted-foreground">
      <summary className="inline-flex min-h-10 cursor-pointer items-center select-none">Show details</summary>
      <ScrollArea className="max-h-60 rounded-lg bg-muted/50"><pre className="p-3 text-xs break-words whitespace-pre-wrap">{JSON.stringify(args, null, 2)}</pre></ScrollArea>
    </details>
  </div>;
}

/** What a browser call was given, in words: its prompt or code, not its JSON. */
function said(input: unknown): string | null {
  if (!input || typeof input !== "object") return null;
  const fields = input as Record<string, unknown>;
  const text = fields.prompt ?? fields.code;
  return typeof text === "string" ? text : null;
}

/** A call Tara made in this browser: it needs no yes, so it shows what was asked and what came back. */
function BrowserCall({ ask, title }: { ask: Extract<ChatAsk, { kind: "device" }>; title: string }) {
  const asked = said(ask.arguments);
  return <section aria-label={title} className="space-y-2 rounded-xl border border-border bg-card px-4 py-3 text-sm">
    <p className="font-medium">{title}{ask.state === "open" ? <span className="font-normal text-muted-foreground">: running…</span> : ask.state === "missed" ? <span className="font-normal text-muted-foreground">: {outcome.missed}</span> : null}</p>
    {asked ? <p className="line-clamp-3 break-words whitespace-pre-wrap text-muted-foreground">{asked}</p> : null}
    {ask.result !== undefined
      ? <ScrollArea className="max-h-60 rounded-lg bg-muted/50">
        <pre className={`p-3 text-xs break-words whitespace-pre-wrap ${ask.ok === false ? "text-destructive" : ""}`}>{ask.result}{ask.cut ? "\n…" : ""}</pre>
      </ScrollArea>
      : null}
    <details className="text-xs text-muted-foreground">
      <summary className="inline-flex min-h-10 cursor-pointer items-center select-none">Arguments</summary>
      <CallDetails args={ask.arguments} />
    </details>
  </section>;
}

/** A message Tara wrote for the person, when these are all its parts; anything unexpected keeps the full card. */
export function letter(tool: string, args: unknown): { to: string; subject: string; body: string } | null {
  if (tool !== "send_message" || !args || typeof args !== "object" || Array.isArray(args)) return null;
  const { to, subject = "", body, ...rest } = args as Record<string, unknown>;
  if (Object.keys(rest).length || !Array.isArray(to) || !to.length || !to.every((one) => typeof one === "string") || typeof subject !== "string" || typeof body !== "string") return null;
  return { to: to.map((one: string) => `@${one.trim().replace(/^@/, "")}`).join(", "), subject, body };
}

/** A question from Tara, or an action waiting for a yes. */
export function AskCard({ ask, onReply }: { ask: ChatAsk; onReply: (reply: ChatReply) => Promise<void> }) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const reply = (value: ChatReply) => {
    setSending(true);
    void onReply(value).finally(() => setSending(false));
  };
  const title = ask.kind === "question" ? ask.question : ask.kind === "device" ? `${BROWSER_TOOLS[ask.tool] ? "In this browser" : "On your computer"}: ${BROWSER_TOOLS[ask.tool] ?? ask.tool.replace("local_", "").replaceAll("_", " ")}` : friendlyTool(ask.tool);

  if (ask.kind === "device" && BROWSER_TOOLS[ask.tool]) return <BrowserCall ask={ask} title={title} />;

  const mail = ask.kind === "approval" ? letter(ask.tool, ask.arguments) : null;
  if (mail && ask.kind === "approval" && ask.state === "open") return <section aria-label={`Send to ${mail.to}?`} className="space-y-3 rounded-xl border border-border bg-card px-4 py-3 text-sm">
    <p className="font-medium break-words">Send to {mail.to}?</p>
    <div className="rounded-lg bg-muted/50 px-3 py-2">
      {mail.subject ? <p className="font-medium break-words">{mail.subject}</p> : null}
      <p className="break-words whitespace-pre-wrap">{mail.body}</p>
    </div>
    <div className="flex gap-2">
      <Button type="button" className="min-h-10 px-4" disabled={sending} onClick={() => reply({ allow: true })}>Send</Button>
      <Button type="button" variant="outline" className="min-h-10 px-4" disabled={sending} onClick={() => reply({ allow: false })}>Don’t send</Button>
    </div>
  </section>;

  // Once decided, an approval or question shrinks to one line; the full arguments stay one click away.
  if (ask.kind !== "device" && ask.state !== "open") {
    return <details aria-label={title} className="rounded-xl border border-border bg-card px-3 py-2 text-sm text-muted-foreground">
      <summary className="cursor-pointer break-words select-none">
        <span className="font-medium text-foreground">{ask.kind === "question" ? ask.question : friendlyTool(ask.tool)}</span>
        {` · ${outcome[ask.state]}${ask.answer ? `: ${ask.answer}` : ""}`}
      </summary>
      {ask.kind !== "question" ? <div className="mt-2"><CallDetails args={ask.arguments} /></div> : null}
    </details>;
  }

  return <section aria-label={title} className="space-y-3 rounded-xl border border-border bg-card px-4 py-3 text-sm">
    <div className="space-y-0.5">
      <p className="font-medium break-words whitespace-pre-wrap">{title}</p>
      {ask.kind !== "question" ? <p className="text-xs text-muted-foreground">Tara asks to run this with the details below.</p> : null}
    </div>
    {/* All of it, so nobody says yes to what they cannot see. */}
    {ask.kind !== "question" ? <CallDetails args={ask.arguments} /> : null}
    {ask.kind === "device"
      ? <p className="text-muted-foreground">{BROWSER_TOOLS[ask.tool]
        ? (ask.state === "open" ? "Running in the browser tab this was sent from." : ask.state === "missed" ? outcome.missed : "Done in the browser.")
        : (ask.state === "open" ? "Waiting for the terminal where you ran tara local." : ask.state === "missed" ? outcome.missed : "Done in the terminal.")}</p>
      : ask.state !== "open"
      ? <p className="text-muted-foreground">{outcome[ask.state]}{ask.answer ? `: ${ask.answer}` : ""}</p>
      : ask.kind === "approval"
        ? <div className="flex gap-2">
          <Button type="button" size="sm" disabled={sending} onClick={() => reply({ allow: true })}>Allow</Button>
          <Button type="button" size="sm" variant="outline" disabled={sending} onClick={() => reply({ allow: false })}>Don’t allow</Button>
        </div>
        : <div className="space-y-2">
          {ask.options.length ? <div className="flex flex-wrap gap-2">
            {ask.options.map((option, at) => <Button key={at} type="button" size="sm" variant="outline" disabled={sending} className="h-auto min-h-7 py-1 whitespace-normal" onClick={() => reply({ text: option })}>{option}</Button>)}
          </div> : null}
          <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); if (text.trim()) reply({ text: text.trim() }); }}>
            <Input value={text} onChange={(event) => setText(event.target.value)} maxLength={4000} aria-label="Your answer" placeholder="Your answer" />
            <Button type="submit" size="sm" disabled={sending || !text.trim()}>Answer</Button>
          </form>
        </div>}
  </section>;
}
