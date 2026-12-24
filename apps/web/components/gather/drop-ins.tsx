"use client";

import Link from "next/link";
import { Check, LoaderCircle, Video } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Button } from "@tara/ui/ui/button";
import { errorText } from "@/lib/api";
import { gatherClient, type DropIn } from "@/lib/gather/client";

import { LiveDot, Section, Seats, WhenStacked } from "./gather-parts";

const OPEN_LIMITS = { title: 80, about: 300, language: 40, daysAhead: 14, people: 4 } as const;
const TOPIC_IDEAS = ["Selling online in Thailand", "Finding a fabric supplier", "First time founders", "Practise English for business", "Show what you're building"];
const blank = "mx-1 inline-block min-w-0 max-w-full border-b-2 border-dashed border-accent/60 bg-transparent px-0.5 font-medium text-foreground outline-none placeholder:font-normal placeholder:text-muted-foreground focus:border-solid focus:border-accent";
const pill = (on: boolean) => `mx-0.5 inline-flex h-9 items-center rounded-full border px-3.5 align-middle text-base transition-colors focus-visible:outline-2 focus-visible:outline-ring ${on ? "border-transparent bg-foreground text-background" : "border-border text-muted-foreground hover:border-foreground/40 hover:text-foreground"}`;

/** `datetime-local` value for a date in the viewer's zone. */
const localInput = (date: Date) => new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

export function DropIns({ initial, composing, onComposingChange }: { initial: DropIn[]; composing: boolean; onComposingChange: (open: boolean) => void }) {
  const [meetings, setMeetings] = useState(initial);
  const [error, setError] = useState<string | null>(null);

  // Fresh on every open, and again when the viewer comes back to the tab: times move on in the background.
  useEffect(() => {
    const refresh = () => { if (document.visibilityState === "visible") gatherClient.dropIns().then((next) => setMeetings(next.dropIns), () => {}); };
    refresh();
    document.addEventListener("visibilitychange", refresh);
    return () => document.removeEventListener("visibilitychange", refresh);
  }, []);

  const act = async (id: string, action: "join" | "leave" | "cancel") => {
    setError(null);
    try {
      const done = await gatherClient.changeDropIn(id, action);
      const next = (await gatherClient.dropIns()).dropIns;
      // Jumping into a call that is on now goes straight into the room.
      if (done.code && next.some((meeting) => meeting.openId === id && meeting.state === "live")) { window.location.assign(`/meet/${done.code}`); return; }
      setMeetings(next);
    }
    catch (cause) { setError(errorText(cause)); }
  };

  const live = meetings.filter((meeting) => meeting.state === "live").length;

  return <Section
    id="drop-in"
    title="Drop in"
    hint={live ? <><LiveDot label={`${live} happening now`} /> <span className="ml-1">Open calls on a topic. Up to {OPEN_LIMITS.people} people, 30 minutes.</span></> : `Open calls on a topic. Up to ${OPEN_LIMITS.people} people, 30 minutes. Anyone can join.`}
    action={composing ? null : <Button variant="outline" onClick={() => onComposingChange(true)}>Host one</Button>}
  >
    {composing ? <HostSentence onCancel={() => onComposingChange(false)} onHosted={(next) => { setMeetings(next); onComposingChange(false); }} /> : null}
    {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
    {meetings.length ? <ul className="border-b border-border">
      {meetings.map((meeting) => <OpenRow key={meeting.openId} meeting={meeting} onAct={(action) => act(meeting.openId, action)} />)}
    </ul> : composing ? null : <div className="border-y border-dashed border-border py-8 text-center">
      <p className="text-lg font-medium">Nobody is hosting right now.</p>
      <p className="mt-1 text-sm text-muted-foreground">Pick a topic and people can drop in. It takes ten seconds.</p>
      <Button className="mt-4" variant="accent" onClick={() => onComposingChange(true)}>Host the first one</Button>
    </div>}
  </Section>;
}

function OpenRow({ meeting, onAct }: { meeting: DropIn; onAct: (action: "join" | "leave" | "cancel") => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const run = async (action: "join" | "leave" | "cancel") => { setBusy(true); try { await onAct(action); } finally { setBusy(false); setConfirmCancel(false); } };
  const isLive = meeting.state === "live";
  const enter = meeting.code && isLive ? <Button variant="accent" nativeButton={false} render={<Link href={`/meet/${meeting.code}`} />}><Video className="size-4" />{meeting.isHost ? "Open the room" : "Join the call"}</Button> : null;

  let actions: React.ReactNode;
  if (meeting.isHost) {
    actions = <>{enter ?? <span className="text-sm text-muted-foreground">You&apos;re hosting</span>}
      {confirmCancel
        ? <><span className="text-sm">Cancel it?</span><Button size="sm" variant="outline" disabled={busy} onClick={() => void run("cancel")}>Yes, cancel</Button><Button size="sm" variant="ghost" onClick={() => setConfirmCancel(false)}>Keep</Button></>
        : <Button size="sm" variant="ghost" onClick={() => setConfirmCancel(true)}>Cancel</Button>}</>;
  } else if (meeting.joined) {
    actions = <>{enter ?? <span className="inline-flex items-center gap-1 text-sm font-medium"><Check className="size-4 text-accent" />You&apos;re in</span>}
      <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run("leave")}>Leave</Button></>;
  } else if (meeting.spotsLeft > 0) {
    actions = <Button variant={isLive ? "accent" : "default"} disabled={busy} onClick={() => void run("join")}>{busy ? <LoaderCircle className="size-4 animate-spin" /> : null}{isLive ? "Jump in" : "Save me a place"}</Button>;
  } else {
    actions = <span className="text-sm text-muted-foreground">Full</span>;
  }

  return <li className="grid grid-cols-[4.5rem_1fr] gap-x-4 gap-y-3 border-t border-border py-5 sm:grid-cols-[5.5rem_1fr_auto] sm:items-center">
    <div className="pt-0.5 sm:pt-0">{isLive ? <LiveDot /> : <WhenStacked iso={meeting.startsAt} />}</div>
    <div className="min-w-0 space-y-2">
      <p className="text-lg font-medium leading-snug text-pretty">{meeting.title}</p>
      {meeting.about ? <p className="text-sm text-muted-foreground text-pretty">{meeting.about}</p> : null}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm text-muted-foreground">
        <Seats names={[meeting.host, ...meeting.people]} free={meeting.spotsLeft} />
        <span>{meeting.isHost ? "Hosted by you" : `Hosted by ${meeting.host}`}{meeting.language ? ` · in ${meeting.language}` : ""}</span>
        {isLive && meeting.inCall !== null ? <span>{meeting.inCall ? `${meeting.inCall} in the call now` : "Nobody in the call yet"}</span> : null}
      </div>
    </div>
    <div className="col-span-2 flex flex-wrap items-center gap-2 sm:col-span-1 sm:justify-end">{actions}</div>
  </li>;
}

/** "Let's talk about ___, starting now, in ___." One line instead of a form. */
function HostSentence({ onCancel, onHosted }: { onCancel: () => void; onHosted: (meetings: DropIn[]) => void }) {
  const [title, setTitle] = useState("");
  const [about, setAbout] = useState("");
  const [language, setLanguage] = useState("");
  const [later, setLater] = useState(false);
  const [at, setAt] = useState("");
  const [range] = useState(() => { const now = new Date(); return { min: localInput(now), max: localInput(new Date(now.getTime() + OPEN_LIMITS.daysAhead * 86_400_000)) }; });
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const topic = useRef<HTMLInputElement>(null);
  const key = useRef("");
  useEffect(() => { topic.current?.focus(); }, []);

  async function host() {
    const startsAt = later ? (at ? new Date(at).toISOString() : "") : "now";
    if (title.trim().length < 3) { setError("Say what it is about."); return; }
    if (!startsAt) { setError("Pick a day and time."); return; }
    setError(null); setSaving(true);
    try {
      key.current ||= crypto.randomUUID();
      await gatherClient.host({ title: title.trim(), about: about.trim(), language: language.trim(), startsAt }, key.current);
      key.current = "";
      onHosted((await gatherClient.dropIns()).dropIns);
    } catch (cause) {
      setError(errorText(cause));
    } finally { setSaving(false); }
  }

  return <div className="space-y-4 rounded-2xl bg-muted/60 p-5 sm:p-6">
    <p className="text-xl leading-[2.4] sm:text-2xl">
      Let&apos;s talk about
      <input ref={topic} aria-label="Topic" className={blank} size={Math.max(18, title.length)} maxLength={OPEN_LIMITS.title} placeholder="a topic" value={title} onChange={(event) => setTitle(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") void host(); }} />,
      starting
      <button type="button" aria-pressed={!later} className={pill(!later)} onClick={() => setLater(false)}>now</button>
      <button type="button" aria-pressed={later} className={pill(later)} onClick={() => setLater(true)}>later</button>
      {later ? <input aria-label="Day and time" type="datetime-local" step={900} min={range.min} max={range.max} value={at} onChange={(event) => setAt(event.target.value)} className="mx-1 inline-block h-10 rounded-lg border border-input bg-background px-2 align-middle text-base" /> : null}
      , in
      <input aria-label="Language (optional)" className={blank} size={Math.max(8, language.length)} maxLength={OPEN_LIMITS.language} placeholder="any language" value={language} onChange={(event) => setLanguage(event.target.value)} />.
    </p>
    <div className="flex flex-wrap gap-1.5" aria-label="Topic ideas">
      {TOPIC_IDEAS.map((idea) => <button key={idea} type="button" className="h-8 rounded-full border border-border bg-background px-3 text-sm text-muted-foreground hover:border-foreground/40 hover:text-foreground" onClick={() => setTitle(idea)}>{idea}</button>)}
    </div>
    <input aria-label="A line about it (optional)" className="h-10 w-full rounded-lg border border-input bg-background px-3 text-[15px] outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30" maxLength={OPEN_LIMITS.about} placeholder="Add a line about it, if you like" value={about} onChange={(event) => setAbout(event.target.value)} />
    {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
    <div className="flex flex-wrap items-center gap-2">
      <Button variant="accent" disabled={saving} onClick={() => void host()}>{saving ? <LoaderCircle className="size-4 animate-spin" /> : null}{later ? "Post it" : "Start it now"}</Button>
      <Button variant="ghost" onClick={onCancel}>Not now</Button>
      <span className="text-xs text-muted-foreground">Anyone signed in sees the topic and your first name.</span>
    </div>
  </div>;
}
