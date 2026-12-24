"use client";

import { Check, Copy, Square, Volume2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Button } from "../ui/button";
import { speakText, speechSupported, stopSpeech } from "../speech";
import { useChatHost } from "./host";

/** Copy + read aloud for one assistant reply. Shown under the message. */
export function MessageActions({ text, copy: withCopy = true, speak = true }: { text: string; copy?: boolean; speak?: boolean }) {
  const [copied, setCopied] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  // Asked for on hover: it depends on the reply and on settings that may have changed since it arrived.
  const [about, setAbout] = useState("");
  const [problem, setProblem] = useState("");
  const chosen = useChatHost().readAloud;
  const canSpeak = speak && (!!chosen || speechSupported());
  // Only the reply being read is stopped when it leaves the screen. A ref, so that nothing is stopped when this one
  // merely finishes: by then another reply may be the one speaking.
  const mine = useRef<(() => void) | null>(null);
  useEffect(() => () => mine.current?.(), []);
  if (!text.trim()) return null;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const area = document.createElement("textarea");
      area.value = text;
      document.body.appendChild(area);
      area.select();
      document.execCommand("copy");
      area.remove();
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  const toggleSpeech = () => {
    const stop = chosen ? chosen.stop : stopSpeech;
    const done = () => { mine.current = null; setSpeaking(false); };
    if (speaking) {
      done();
      stop();
      return;
    }
    const started = chosen ? chosen.read(text, done) : speakText(text, done);
    setProblem(typeof started === "string" ? started : "");
    if (started === true) {
      mine.current = stop;
      setSpeaking(true);
    }
  };

  return <div className="flex items-center gap-1">
    {withCopy ? <Button type="button" variant="ghost" size="icon-sm" className="h-7 min-w-7 rounded-md text-muted-foreground hover:text-foreground" aria-label="Copy message" title="Copy message" onClick={copy}>
      {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
    </Button> : null}
    {canSpeak ? <Button type="button" variant="ghost" size="icon-sm" className="h-7 min-w-7 rounded-md text-muted-foreground hover:text-foreground" aria-label={speaking ? "Stop reading aloud" : "Read aloud"} title={speaking ? "Stop reading aloud" : about ? `Read aloud · ${about}` : "Read aloud"}
      onPointerEnter={() => setAbout(chosen?.about?.(text) ?? "")} onFocus={() => setAbout(chosen?.about?.(text) ?? "")} onClick={toggleSpeech}>
      {speaking ? <Square aria-hidden="true" /> : <Volume2 aria-hidden="true" />}
    </Button> : null}
    {problem ? <span role="status" className="text-xs text-muted-foreground">{problem}</span> : null}
  </div>;
}
