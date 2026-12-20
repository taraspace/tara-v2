"use client";

/** AI viewers for the streamer: every 20 seconds a still from their own video goes to the core, which asks a vision
 * model for a few chat lines from AI personas; they drip in slowly, each marked AI. A viewer's question can be answered
 * in the box and the next batch replies to it. Nothing is kept; credit is spent per batch (`crowd_routes.rs`). */
import { useEffect, useRef, useState, type FormEvent, type RefObject } from "react";

import { Bot, Send } from "lucide-react";
import { Button } from "@tara/ui/ui/button";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { errorText } from "@/lib/api";
import { authorization, browserFetch, failure } from "@/lib/core";

type Line = { key: number; name: string; text: string; ask: boolean; you?: boolean };
const EVERY_MS = 20_000;
const MAX_BATCHES = 90;
const COLOURS = ["text-red-400", "text-orange-400", "text-yellow-300", "text-green-400", "text-teal-300", "text-sky-400", "text-violet-400", "text-pink-400"];
const EMOTES: Record<string, string> = { ":pog:": "😮", ":kek:": "🤣", ":heart:": "💜", ":cat:": "🐱", ":frog:": "🐸", ":gg:": "👏" };
const colour = (name: string) => COLOURS[[...name].reduce((sum, ch) => sum + ch.charCodeAt(0), 0) % COLOURS.length];
const emotes = (text: string) => text.replace(/:\w+:/g, (each) => EMOTES[each] ?? each);

function still(video: HTMLVideoElement | null) {
  if (!video || video.videoWidth === 0) return null;
  const scale = Math.min(1, 640 / video.videoWidth);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(video.videoWidth * scale);
  canvas.height = Math.round(video.videoHeight * scale);
  canvas.getContext("2d")?.drawImage(video, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.6).split(",")[1] ?? null;
}

export function AiCrowd({ streamId, video, active }: { streamId: string; video: RefObject<HTMLVideoElement | null>; active: boolean }) {
  const [on, setOn] = useState(false);
  const [lines, setLines] = useState<Line[]>([]);
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string>();
  const [batches, setBatches] = useState(0);
  const said = useRef<string[]>([]);
  const recent = useRef<string[]>([]);
  const counter = useRef(0);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [lines.length]);

  useEffect(() => {
    if (!on || !active) return;
    let stopped = false;
    let count = 0;
    const drip = (batch: Omit<Line, "key">[]) => {
      let wait = 1200;
      for (const line of batch) {
        wait += 1500 + Math.random() * 4500;
        timers.current.push(setTimeout(() => {
          if (stopped) return;
          counter.current += 1;
          recent.current = [...recent.current, `${line.name}: ${line.text}`].slice(-14);
          setLines((all) => [...all.slice(-150), { ...line, key: counter.current }]);
        }, wait));
      }
    };
    const round = async () => {
      const frame = still(video.current);
      if (!frame) return;
      const spoken = said.current;
      said.current = [];
      try {
        const response = await browserFetch(`/v1/live/${encodeURIComponent(streamId)}/crowd`, {
          method: "POST",
          headers: { ...(await authorization()), "content-type": "application/json" },
          body: JSON.stringify({ frame, said: spoken, recent: recent.current, lines: 4 }),
        });
        if (!response.ok) throw await failure(response);
        const body = (await response.json()) as { lines: { name: string; text: string; ask: boolean }[] };
        if (!stopped) { setProblem(undefined); drip(body.lines); }
      } catch (caught) {
        said.current = [...spoken, ...said.current];
        if (!stopped) setProblem(errorText(caught));
      }
    };
    const tick = () => {
      if (count >= MAX_BATCHES) { setOn(false); setProblem("AI viewers stopped after 30 minutes. Switch them on to go again."); return; }
      count += 1;
      setBatches(count);
      void round();
    };
    const first = setTimeout(tick, 2500);
    const every = setInterval(tick, EVERY_MS);
    return () => { stopped = true; clearTimeout(first); clearInterval(every); timers.current.forEach(clearTimeout); timers.current = []; };
  }, [on, active, streamId, video]);

  const reply = (event: FormEvent) => {
    event.preventDefault();
    const body = text.trim();
    if (!body) return;
    said.current = [...said.current, body].slice(-5);
    counter.current += 1;
    recent.current = [...recent.current, `streamer: ${body}`].slice(-14);
    setLines((all) => [...all, { key: counter.current, name: "You", text: body, ask: false, you: true }]);
    setText("");
  };

  return <section aria-label="AI viewers" className="flex h-80 min-h-0 flex-col overflow-hidden rounded-lg border border-border bg-black text-white">
    <div className="flex items-center gap-2 border-b border-white/10 px-3 py-2">
      <Bot aria-hidden="true" className="size-4" />
      <span className="flex-1 text-sm font-medium">Chat <span className="ml-1 rounded bg-white/15 px-1.5 py-0.5 text-[10px] uppercase tracking-wide">AI viewers</span></span>
      <Button size="sm" variant={on ? "outline" : "accent"} disabled={!active} onClick={() => { setProblem(undefined); setOn((value) => !value); }}>{on ? "Stop" : "Add AI viewers"}</Button>
    </div>
    <ScrollArea className="min-h-0 flex-1">
      <div className="space-y-1.5 p-3 text-sm">
        {lines.length === 0 ? <p className="text-white/60">{active ? "Turn on AI viewers and a crowd of AI personas will react to your stream, about every 20 seconds. They are labelled AI and watch a still from your video; answer their questions below." : "Go live first, then add AI viewers."}</p> : null}
        {lines.map((line) => <p key={line.key} className="break-words leading-snug">
          <span className={`font-bold ${line.you ? "text-white" : colour(line.name)}`}>{line.name}</span>
          {line.you ? null : <span className="ml-1 rounded bg-white/15 px-1 text-[9px] align-middle">AI</span>}
          <span className="text-white/90">: {emotes(line.text)}</span>
          {line.ask ? <span className="ml-1 text-xs text-yellow-300">← asks you</span> : null}
        </p>)}
        <div ref={end} />
      </div>
    </ScrollArea>
    {problem ? <p role="alert" className="px-3 pb-1 text-xs text-red-300">{problem}</p> : null}
    {on ? <p className="px-3 pb-1 text-[11px] text-white/50">Batch {batches} of {MAX_BATCHES} · each uses a little of your credit</p> : null}
    <form onSubmit={reply} className="flex gap-2 border-t border-white/10 p-2">
      <input value={text} onChange={(event) => setText(event.target.value)} placeholder="Say something to your viewers…" aria-label="Reply to AI viewers" maxLength={300}
        className="min-w-0 flex-1 rounded-md bg-white/10 px-3 py-2 text-sm placeholder:text-white/40" />
      <Button type="submit" size="icon" variant="outline" aria-label="Send" disabled={!text.trim() || !on}><Send aria-hidden="true" /></Button>
    </form>
  </section>;
}
