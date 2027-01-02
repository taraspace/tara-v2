"use client";

import { useEffect, useState, useSyncExternalStore, type CSSProperties } from "react";
import { X } from "lucide-react";

import { ActingBuddy, ACTS, PALE, TREATS } from "@/components/chat/buddy-drawing";
import { buddyOf, getAppearanceServerSnapshot, getAppearanceSnapshot, setStoredAppearance, subscribeAppearance } from "@/lib/appearance";
import { buddyLine } from "@/lib/buddy";
import { type BuddyKind } from "@/lib/one-look";
import { useBuddyStore } from "@/stores/buddy-store";
import { TaraLogo } from "@tara/ui/brand/tara-logo";
import { UserAvatar } from "@tara/ui/ui/user-avatar";

type Throw = { id: number; kind: BuddyKind };

const QUIET = ["All quiet. Nothing needs you.", "Still nothing. Enjoy your day!", "I’ll wake up if someone needs you."];
const SAYS_MS = 4500;

/**
 * Sits on the message box: the one chosen in Settings, or the one that came with a one of a kind look. Poked, it moves.
 * For whoever it is open to it also brings what needs them (`stores/buddy-store.ts`): it holds whose it is, and sleeps
 * when nothing does. `working`: in a session it only holds it, without a word. `quiet`: they are writing or speaking.
 * Its × hides it until something needs them. `held`: the microphone is on, and its words must not lose their box.
 */
export function LookBuddy({ quiet = false, working = false, held = false }: { quiet?: boolean; working?: boolean; held?: boolean }) {
  const appearance = useSyncExternalStore(subscribeAppearance, getAppearanceSnapshot, getAppearanceServerSnapshot);
  const open = useBuddyStore((state) => state.open === true);
  const lost = useBuddyStore((state) => state.lost);
  const now = useBuddyStore((state) => state.now);
  const answering = useBuddyStore((state) => state.answering);
  const sending = useBuddyStore((state) => state.sending);
  const cheers = useBuddyStore((state) => state.cheers);
  const [poked, setPoked] = useState<{ kind: BuddyKind; count: number } | null>(null);
  const [flying, setFlying] = useState<readonly Throw[]>([]);
  const [words, setWords] = useState<{ text: string; later: boolean } | null>(null);
  const [asked, setAsked] = useState(0);
  useEffect(() => {
    if (!words) return;
    const timer = setTimeout(() => setWords(null), SAYS_MS);
    return () => clearTimeout(timer);
  }, [words]);
  const buddy = buddyOf(appearance, open);
  // Something was answered: it is glad once, right after the person's own press.
  const [cheered, setCheered] = useState(cheers);
  if (cheers !== cheered) {
    setCheered(cheers);
    if (buddy && cheers) {
      setPoked((was) => ({ kind: buddy.kind, count: (was?.count ?? 0) + 1 }));
      setFlying((all) => [...all, { id: (all.at(-1)?.id ?? 0) + 1, kind: buddy.kind }].slice(-4));
    }
  }
  if (!buddy) return null;
  const { kind, name } = buddy;
  // One that has just moved in has not been poked yet.
  const count = poked?.kind === kind ? poked.count : 0;
  const poke = () => {
    setPoked({ kind, count: count + 1 });
    // Quick pokes overlap; only the last few throws are kept.
    setFlying((all) => [...all, { id: (all.at(-1)?.id ?? 0) + 1, kind }].slice(-4));
  };
  // Being answered or on its way: it is not waiting any more.
  const next = open && !answering && !sending ? now?.next ?? null : null;
  const later = open && !answering && !sending ? now?.later ?? null : null;
  const asleep = open && !lost && !!now && !next && !answering && !sending && !words;
  // Closed: only what needs them brings it back, and the last treats still land.
  if (appearance.buddyHidden && !next && !answering && !sending && !flying.length) return null;
  const close = (byKeyboard: boolean) => {
    const { later: putOff, tell } = useBuddyStore.getState();
    setWords(null);
    setStoredAppearance({ ...appearance, buddyHidden: true });
    if (next) void putOff(next);
    else tell(open ? `${name} is hidden until something needs you.` : `${name} is hidden. Settings, Appearance brings it back.`);
    // The button is gone, so the keyboard goes on to the box.
    if (byKeyboard) document.querySelector<HTMLElement>("[data-composer] textarea")?.focus();
  };
  const bring = () => {
    const { start } = useBuddyStore.getState();
    const need = next ?? (words?.later ? later : null);
    if (need && held) return;
    if (need) { setWords(null); start(need); return; }
    poke();
    if (!open || answering || sending) return;
    if (lost) setWords({ text: "I can’t reach Taraspace right now. I’ll keep trying.", later: false });
    else if (later) setWords({ text: `Ready for ${later.from} now?`, later: true });
    else { setWords({ text: QUIET[asked % QUIET.length], later: false }); setAsked(asked + 1); }
  };
  const says = words?.text ?? (lost && open && !working && !quiet ? "I can’t reach Taraspace right now." : next && !working && !quiet ? buddyLine(next) : null);
  const label = next ? `${name}: ${buddyLine(next)}. Open it` : lost ? `${name} can’t reach Taraspace` : `${name} is ${asleep ? `asleep. ${later ? "Something waits for later" : "Nothing needs you"}` : "here"}`;
  const drawn = <ActingBuddy kind={kind} play={count} asleep={asleep} className="block w-full" />;
  return <div data-look-home className="pointer-events-none relative">
    {says ? <div className="absolute right-24 bottom-2 z-10 flex max-w-[calc(100%-7rem)] justify-end">
      <button type="button" onClick={bring} className="pointer-events-auto min-h-10 min-w-0 rounded-2xl rounded-br-sm border border-border bg-card px-4 py-2 text-left text-sm text-foreground outline-none hover:border-accent/60 focus-visible:ring-2 focus-visible:ring-ring"><span role="status">{says}</span></button>
    </div> : null}
    {/* Cut off only along the box's edge, so a dive goes behind it and a leap is seen whole. */}
    <div className="group/buddy absolute right-9 bottom-0 -mb-px w-11 [clip-path:inset(-10rem_-10rem_0)]">
      {next ? <span aria-hidden="true" className="absolute -top-6 left-1/2 z-10 -translate-x-1/2">
        {next.source === "messages" ? <UserAvatar name={next.from} image={next.image} className="size-6 border border-border bg-card text-xs" /> : <span className="grid size-6 place-items-center rounded-pill border border-border bg-card"><TaraLogo markClassName="size-4" className="[&>span]:hidden" /></span>}
      </span> : lost && open ? <span aria-hidden="true" className="absolute -top-5 left-1/2 -translate-x-1/2 text-sm font-semibold text-muted-foreground">?</span>
        : asleep ? <span aria-hidden="true" className="absolute -top-3 -right-1 text-[10px] text-muted-foreground">z z</span> : null}
      {open
        ? <button type="button" aria-label={label} title={label} onClick={bring} className="pointer-events-auto relative block w-full cursor-pointer rounded-lg outline-none before:absolute before:-inset-x-1 before:-top-5 before:bottom-0 focus-visible:ring-2 focus-visible:ring-ring">{drawn}</button>
        : <div aria-hidden="true" title={name} onClick={poke} className="pointer-events-auto cursor-pointer">{drawn}</div>}
      {/* With a mouse it shows on the buddy; without one, once the buddy was touched or brings something. */}
      {answering || sending ? null : <button type="button" aria-label={next ? `Hide ${name} and bring this back later` : `Hide ${name}`} title={next ? "Not now" : "Hide until something needs you"} onClick={(event) => close(event.detail === 0)} className={`absolute bottom-3 left-full grid size-6 place-items-center rounded-md border border-border bg-card text-muted-foreground outline-none transition-opacity duration-150 before:absolute before:-inset-1.5 hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring ${words || next || (!open && count) ? "pointer-events-auto [@media(hover:hover)]:opacity-0" : "opacity-0 [@media(hover:hover)]:pointer-events-auto"} [@media(hover:hover)]:group-hover/buddy:opacity-100`}>
        <X className="size-3.5" aria-hidden="true" />
      </button>}
    </div>
    {flying.map((one) => {
      const { flight, throws } = ACTS[one.kind];
      const path = TREATS[appearance.buddyThrows === "own" ? throws : appearance.buddyThrows];
      const last = flight.reduce((latest, step, index) => (step[4] >= flight[latest][4] ? index : latest), 0);
      return <div key={one.id} aria-hidden="true" className="absolute right-[3.625rem] bottom-6 z-10 size-0">
        {flight.map(([x, y, turn, size, wait], index) => <svg key={index} viewBox="0 0 24 24" width={size} height={size} className="look-treat absolute" fill={index % 2 ? PALE : "var(--accent)"} fillRule="evenodd"
          style={{ left: -size / 2, top: -size / 2, "--x": `${x}px`, "--y": `${y}px`, "--turn": `${turn}deg`, "--wait": `${wait}ms` } as CSSProperties}
          onAnimationEnd={index === last ? () => setFlying((now) => now.filter((other) => other.id !== one.id)) : undefined}
        ><path d={path} /></svg>)}
      </div>;
    })}
  </div>;
}
