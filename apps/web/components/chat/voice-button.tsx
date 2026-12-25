"use client";

/** The microphone in the message box. While it listens it takes a row of its own: close, a wave of the person's voice,
 * the time, and send. Words arrive in the box as they are said; closing leaves them there to edit. Nothing is sent to
 * Tara on its own, and the sound is not kept. */
import { useEffect, useRef, useState } from "react";
import { ArrowUp, Loader2, Mic, X, Zap } from "lucide-react";

import { Button } from "@tara/ui/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@tara/ui/ui/tooltip";
import { errorText } from "@/lib/api";
import { wav } from "@/lib/interpreter/client";
import { listen, MIC_ENDED, micProblem, type Listening } from "@/lib/interpreter/listen";
import { languageName, providerName, ROUTER, setVoicePrefs, spokenIn, transcribe, useVoicePrefs } from "@/lib/voice/client";
import { allowSound, isEcho, stopReading, useReading } from "@/lib/voice/speak";

/** A microphone left on stops by itself. */
const LONGEST_MS = 5 * 60_000;
/** Auto send waits this long after the last words are written, with nobody speaking. The listener has already let
 * 0.8 s of quiet pass before that. */
const PAUSE_MS = 1_200;
/** Talking over a provider's voice: a voice this loud for this many frames (32 ms each) stops it at once. Only for a
 * provider's sound, which the browser takes out of the microphone; the device's own voices get through, and would stop
 * themselves, so for those the written words decide. */
const CUT_FRAMES = 15;
const CUT_LOUDNESS = 0.09;
/** Quiet frames (32 ms each) that end a clip: a longer wait than the interpreter's, so a sentence is heard whole. */
const PAUSE_FRAMES = 45;
const BARS = 48;
const quiet = () => Array<number>(BARS).fill(0);
/** When a send was asked for. The first message of a new chat moves the box and rebuilds this button: the new one
 * goes on listening. */
let sentAt = 0;
const MOVED_MS = 5_000;
/** Pressing again while it opens cancels, but not the second half of a double tap. */
const DOUBLE_TAP_MS = 600;

type Props = {
  onWords: (words: string) => void;
  onProblem: (problem: string | null) => void;
  /** Whether it is listening now, so the box around it can stand back. */
  onRecording?: (recording: boolean) => void;
  /** Send what was said, once the last of it is written down. Without this the bar has no send button. */
  onSend?: () => void;
};

export function VoiceButton({ onWords, onProblem, onRecording, onSend }: Props) {
  const prefs = useVoicePrefs();
  const reading = useReading();
  const [state, setState] = useState<"off" | "opening" | "on">("off");
  const [speaking, setSpeaking] = useState(false);
  const [wave, setWave] = useState<number[]>(quiet);
  const [writing, setWriting] = useState(0);
  const mic = useRef<Listening | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const frames = useRef(0);
  /** Which recording this is: once the button has gone, whatever the old one still hears is dropped. */
  const take = useRef(0);
  /** A clip of this recording could not be written down: then nothing is sent for the person. */
  const failed = useRef(false);
  const askedAt = useRef(0);
  const hearing = useRef(false);
  const readingNow = useRef(reading);
  const over = useRef(0);
  /** Words are in the box that have not gone yet. */
  const unsent = useRef(false);
  const pause = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  /** `send` as it is at the moment the pause ends. */
  const sendNow = useRef(() => {});
  /** Which wait is running, 0 for none: the ring around send fills while it does, and starts again with each. */
  const [counting, setCounting] = useState(0);
  const waits = useRef(0);
  const hold = () => { clearTimeout(pause.current); setCounting(0); };
  const wait = () => {
    clearTimeout(pause.current);
    setCounting((waits.current += 1));
    pause.current = setTimeout(() => sendNow.current(), PAUSE_MS);
  };
  /** The same two for the listener's callbacks, which were made when the microphone opened. */
  const pausing = useRef({ hold, wait });
  useEffect(() => { pausing.current = { hold, wait }; });
  /** With the router and no language chosen: what this recording turned out to be in, for its later clips. */
  const found = useRef("");
  /** Clips are written down side by side but added in the order they were said. */
  const order = useRef<Promise<void>>(Promise.resolve());
  /** The choice as it is now: changing it while the microphone is open counts from the next clip. */
  const chosen = useRef(prefs);
  useEffect(() => {
    chosen.current = prefs;
    // What was detected belonged to the old choice.
    found.current = "";
  }, [prefs]);
  const words = useRef(onWords);
  useEffect(() => { words.current = onWords; }, [onWords]);
  const tell = useRef(onRecording);
  useEffect(() => { tell.current = onRecording; }, [onRecording]);
  useEffect(() => { tell.current?.(state === "on"); }, [state]);

  const stop = () => {
    clearTimeout(timer.current);
    hold();
    stopReading();
    mic.current?.stop();
    mic.current = null;
    setState("off");
    setSpeaking(false);
    setWave(quiet());
  };
  // Sends what has been said and goes on listening for the next message.
  const send = () => {
    const mine = take.current;
    // The last stretch of speech is handed over at once, so it is in the queue waited for here.
    hold();
    mic.current?.flush();
    clearTimeout(timer.current);
    timer.current = setTimeout(stop, LONGEST_MS);
    // Words said after this belong to the next message: they are added only once this one has gone.
    order.current = order.current.then(() => {
      if (take.current !== mine || failed.current) return;
      sentAt = Date.now();
      unsent.current = false;
      onSend?.();
    });
  };
  useEffect(() => () => { take.current += 1; clearTimeout(timer.current); clearTimeout(pause.current); mic.current?.stop(); }, []);

  const start = async () => {
    if (chosen.current.readAloud !== false) allowSound();
    setState("opening");
    askedAt.current = Date.now();
    failed.current = false;
    unsent.current = false;
    found.current = "";
    onProblem(null);
    const mine = (take.current += 1);
    try {
      const opened = await listen((clip) => {
        if (take.current !== mine) return;
        setWriting((now) => now + 1);
        const now = chosen.current;
        const router = now.model === ROUTER && !now.language;
        const heard = transcribe(wav(clip, 16_000), router && found.current ? { ...now, language: found.current } : now).then(({ text }) => {
          // The language may change in the middle of speaking: each clip's script decides for the next.
          if (router && text) found.current = spokenIn(text);
          return text;
        });
        order.current = order.current
          .then(() => heard)
          .then((text) => {
            // Her own words coming back through the speakers are not the person's.
            if (!text || take.current !== mine || isEcho(text)) return;
            // Anything else said over her is the person cutting in.
            stopReading();
            words.current(text);
            unsent.current = true;
            pausing.current.hold();
            // Still talking means more is coming: the next clip sets the wait again.
            if (chosen.current.autoSend && !hearing.current) pausing.current.wait();
          })
          .catch((problem) => { failed.current = true; onProblem(errorText(problem)); stop(); })
          .finally(() => setWriting((now) => now - 1));
      }, (voice, _score, loudness) => {
        // A noise that stopped the wait and turned out to be nothing starts it again. (Real speech is safe: sending
        // waits for its words.)
        if (!voice && hearing.current && unsent.current && chosen.current.autoSend) pausing.current.wait();
        if (voice && !hearing.current) pausing.current.hold();
        hearing.current = voice;
        over.current = chosen.current.speaker && readingNow.current && voice && loudness > CUT_LOUDNESS ? over.current + 1 : 0;
        if (over.current === CUT_FRAMES && chosen.current.talkOver !== false) stopReading();
        setSpeaking(voice);
        // A frame comes every 32 ms; every other one is plenty to see the wave run.
        if ((frames.current += 1) % 2 === 0) setWave((before) => [...before.slice(1), Math.min(1, loudness * 9)]);
      }, { cancelAll: chosen.current.readAloud !== false, hangover: PAUSE_FRAMES, onEnd: () => {
        if (take.current !== mine) return;
        stop();
        onProblem(MIC_ENDED);
      } });
      if (take.current !== mine) { opened.stop(); return; }
      mic.current = opened;
      timer.current = setTimeout(stop, LONGEST_MS);
      setState("on");
    } catch (problem) {
      if (take.current !== mine) return;
      onProblem(micProblem(problem));
      setState("off");
    }
  };
  /** Whatever still opens belongs to an old take, and closes itself. */
  const cancel = () => {
    if (Date.now() - askedAt.current < DOUBLE_TAP_MS) return;
    take.current += 1;
    setState("off");
  };

  const resume = useRef(() => {});
  useEffect(() => { resume.current = () => void start(); });
  useEffect(() => {
    if (!onSend || Date.now() - sentAt > MOVED_MS) return;
    const soon = setTimeout(() => { sentAt = 0; resume.current(); }, 50);
    return () => clearTimeout(soon);
    // Only when the button appears.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => { sendNow.current = send; });
  // With talking over turned off, the microphone does not listen while a reply is read (and a moment after).
  const talkOver = prefs.talkOver !== false;
  useEffect(() => {
    readingNow.current = reading;
    if (state !== "on") return;
    if (reading && !talkOver) { pausing.current.hold(); mic.current?.mute(true); return; }
    const soon = setTimeout(() => mic.current?.mute(false), 500);
    return () => clearTimeout(soon);
  }, [reading, state, talkOver]);

  if (state === "on") {
    // One quiet row: close, the person's voice, auto send and send. Who is listening is said on the microphone's hover.
    return <div role="group" aria-label="Listening" onKeyDown={(event) => { if (event.key === "Escape") stop(); }}
      className="order-first flex h-9 min-w-0 flex-1 animate-in items-center gap-3 duration-200 fade-in motion-reduce:animate-none">
      <Button type="button" size="icon" variant="ghost" className="size-9 shrink-0 rounded-full text-muted-foreground" aria-label="Close the microphone" title="Close the microphone" onClick={stop}><X aria-hidden="true" /></Button>
      <span aria-hidden="true" className="flex h-8 min-w-0 flex-1 items-center justify-end gap-[3px] overflow-hidden [mask-image:linear-gradient(to_right,transparent,black_35%)]">
        {wave.map((level, at) => <span key={at} className={`w-0.5 shrink-0 rounded-full transition-colors ${speaking ? "bg-foreground" : "bg-muted-foreground/40"}`} style={{ height: `${2 + Math.round(level * 26)}px` }} />)}
      </span>
      {writing ? <Loader2 className="size-3.5 shrink-0 animate-spin text-muted-foreground motion-reduce:animate-none" aria-label="Writing" /> : null}
      {onSend ? <Tooltip>
        <TooltipTrigger render={<button type="button" aria-pressed={!!prefs.autoSend} aria-label="Auto send" onClick={() => { hold(); setVoicePrefs({ ...prefs, autoSend: !prefs.autoSend }); }}
          className={`grid size-7 shrink-0 place-items-center rounded-full outline-none transition-all duration-200 focus-visible:ring-2 focus-visible:ring-ring active:scale-90 motion-reduce:transition-none ${prefs.autoSend ? "bg-accent text-accent-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground"}`} />}>
          <Zap key={String(!!prefs.autoSend)} className={`size-3.5 animate-in zoom-in-50 spin-in-12 duration-300 motion-reduce:animate-none ${prefs.autoSend ? "fill-current" : ""}`} aria-hidden="true" />
        </TooltipTrigger>
        <TooltipContent>{prefs.autoSend ? "Auto send is on: pause and it goes" : "Auto send: send by itself when you pause"}</TooltipContent>
      </Tooltip> : null}
      {onSend
        ? <span className="relative flex shrink-0">
          {counting ? <svg key={counting} aria-hidden="true" viewBox="0 0 40 40" className="pointer-events-none absolute -inset-1 size-11 -rotate-90 motion-reduce:hidden">
            <circle cx="20" cy="20" r="18" fill="none" strokeWidth="2" strokeLinecap="round" pathLength="100" strokeDasharray="100" className="stroke-accent" style={{ animation: `voice-countdown ${PAUSE_MS}ms linear forwards` }} />
          </svg> : null}
          <Button type="button" size="icon" variant="accent" className="size-9 rounded-full" aria-label="Send and keep listening" title="Send" autoFocus onClick={send}><ArrowUp aria-hidden="true" /></Button>
        </span>
        : null}
    </div>;
  }
  return <span className="flex shrink-0 items-center gap-1.5">
    {writing ? <span role="status" className="text-xs text-muted-foreground">Writing…</span> : null}
    <Tooltip>
      <TooltipTrigger render={<Button type="button" size="icon" variant="ghost" aria-label={state === "opening" ? "Cancel opening the microphone" : "Speak your message"} className="size-9 rounded-full text-muted-foreground hover:text-foreground" onClick={() => { if (state === "opening") cancel(); else void start(); }} />}>
        {state === "opening" || writing ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <Mic aria-hidden="true" />}
      </TooltipTrigger>
      <TooltipContent>
        <span className="block font-medium">Speak · {providerName(prefs.model)}</span>
        {/* The model too: several are Gemini's, and the name alone would not change between them. */}
        <span className="block opacity-75">{prefs.model === ROUTER ? "Sarvam or Gemini, by language" : prefs.model}</span>
        <span className="block opacity-75">{languageName(prefs.language)}</span>
      </TooltipContent>
    </Tooltip>
  </span>;
}
