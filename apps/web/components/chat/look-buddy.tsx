"use client";

import { useEffect, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";

import { buddyOf, getAppearanceServerSnapshot, getAppearanceSnapshot, subscribeAppearance } from "@/lib/appearance";
import { buddyLine } from "@/lib/buddy";
import { type BuddyKind } from "@/lib/one-look";
import { useBuddyStore } from "@/stores/buddy-store";
import { TaraLogo } from "@tara/ui/brand/tara-logo";
import { UserAvatar } from "@tara/ui/ui/user-avatar";

const HEAD = <path d="M7 34V24a17 15 0 0 1 34 0v10z" />;
const line = { fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round" } as const;
/** A lighter patch: a belly, a snout, a cheek. */
const PALE = "color-mix(in oklab, var(--accent) 55%, white)";
/** A deeper one: a shell, a stripe, a cap. */
const DEEP = "color-mix(in oklab, var(--accent) 72%, black)";

type Look = { body: ReactNode; face?: ReactNode; /** Where the eyes are, `[x, y, size]` each. */ eyes?: readonly (readonly [number, number, number])[] };
const EYES = [[17, 18, 2.3], [31, 18, 2.3]] as const;

/** Every one has its own shape, drawn in a 48 wide box whose bottom edge is the message box. */
const LOOKS: Record<BuddyKind, Look> = {
  cat: { body: <><path d="M8 16 9 3l10 7zM40 16 39 3 29 10z" />{HEAD}</>, face: <path d="M22.500 23h3L24 25zM11 22l-6-1M11 25l-6 1M37 22l6-1M37 25l6 1" fill="currentColor" stroke="currentColor" strokeWidth="1.200" strokeLinecap="round" /> },
  bunny: { body: <><ellipse cx="17" cy="7" rx="4" ry="10" transform="rotate(-9 17 7)" /><ellipse cx="31" cy="7" rx="4" ry="10" transform="rotate(12 31 7)" />{HEAD}</>, face: <path d="M22.500 23h3L24 25zM22.500 27h3v3h-3z" fill="currentColor" /> },
  ghost: { body: <path d="M9 34V16a15 15 0 0 1 30 0v18z" />, eyes: [[18, 15, 2.6], [30, 15, 2.6]], face: <ellipse cx="24" cy="23" rx="2.400" ry="3.400" fill="currentColor" /> },
  frog: { body: <><circle cx="14" cy="11" r="6" /><circle cx="34" cy="11" r="6" />{HEAD}</>, eyes: [[14, 11, 2.6], [34, 11, 2.6]], face: <path d="M16 24q8 6 16 0" {...line} /> },
  octopus: { body: <><path d="M10 24V14a14 14 0 0 1 28 0v10z" /><path d="M10 22q0 8-5 7M17 24v10M24 24v10M31 24v10M38 22q0 8 5 7" fill="none" stroke="var(--accent)" strokeWidth="5.500" strokeLinecap="round" /></>, eyes: [[18, 15, 2.6], [30, 15, 2.6]], face: <circle cx="24" cy="21" r="1.700" {...line} strokeWidth="1.500" /> },
  alien: { body: <><path d="M17 8 13 1M31 8l4-7" stroke="var(--accent)" strokeWidth="2" strokeLinecap="round" /><circle cx="13" cy="0" r="2.600" /><circle cx="35" cy="0" r="2.600" /><path d="M24 5c12 0 18 7 17 14-1 6-7 10-10 15H17C14 29 8 25 7 19 6 12 12 5 24 5z" /></>, eyes: [[24, 16, 5]], face: <><circle cx="25.700" cy="14.300" r="1.500" fill={PALE} /><path d="M20 26q4 3 8 0" {...line} /></> },
  fox: { body: <><path d="M5 1l13 8h12L43 1l-1 19-13 14H19L6 20z" /><path d="M7 20l12 2 5 12h-5L7 21zM41 20l-12 2-5 12h5l12-13z" fill={PALE} /></>, eyes: [[17, 17, 2.1], [31, 17, 2.1]], face: <circle cx="24" cy="30" r="2.600" fill="currentColor" /> },
  penguin: { body: <><path d="M10 34V17a14 16 0 0 1 28 0v17z" fill={DEEP} /><path d="M14 34V20q0-8 5.500-8 3.500 0 4.500 4 1-4 4.500-4Q34 12 34 20v14z" fill={PALE} /></>, eyes: [[19, 18, 2.1], [29, 18, 2.1]], face: <path d="M20.500 22h7L24 26.500z" fill="currentColor" /> },
  dino: { body: <g transform="matrix(-1 0 0 1 48 0)"><path d="M8 13l-5 2 3 5-5 2 4 5-4 3 5 4h8V12zM13 7l-5-1 1 7z" fill={DEEP} /><path d="M10 34V14C10 7 15 4 22 4h13q9 0 9 8v3q0 6-8 6h-7v13z" /></g>, eyes: [[24, 11, 2.4]], face: <g transform="matrix(-1 0 0 1 48 0)"><path d="M31 16.500h11" {...line} /><circle cx="39.500" cy="9.500" r="1" fill="currentColor" /></g> },
  robot: { body: <><path d="M24 7V0" stroke="var(--accent)" strokeWidth="2.200" /><circle cx="24" cy="-.500" r="2.800" /><path d="M3 15h5v10H3zM40 15h5v10h-5z" fill={DEEP} /><rect x="8" y="6" width="32" height="28" rx="5" /><rect x="12" y="11" width="24" height="11" rx="4" fill={PALE} /></>, eyes: [[18, 16.500, 2.4], [30, 16.500, 2.4]], face: <path d="M16 27h16M20 25v4M24 25v4M28 25v4" {...line} strokeWidth="1.500" /> },
  mushroom: { body: <><path d="M15 17h18l2 17H13z" fill={PALE} /><path d="M2 19C2 7 11 0 24 0s22 7 22 19q-22 5-44 0z" /><path d="M10 9a3.500 3 0 1 0 7 0 3.500 3 0 1 0-7 0zM22 5a3 2.500 0 1 0 6 0 3 2.500 0 1 0-6 0zM31 12a4 3 0 1 0 8 0 4 3 0 1 0-8 0z" fill={PALE} /></>, eyes: [[20, 25, 1.9], [28, 25, 1.9]], face: <path d="M22 29q2 1.500 4 0" {...line} strokeWidth="1.500" /> },
  cactus: { body: <><path d="M9 14v6q0 5 6 5M39 9v7q0 5-6 5" fill="none" stroke="var(--accent)" strokeWidth="6" strokeLinecap="round" /><path d="M14 34V12a10 11 0 0 1 20 0v22z" /><path d="M24-4l1.500 3 3-1-1 3 3 1.500-3.500 1L24 6l-3-2.500-3.500-1 3-1.500-1-3 3 1z" fill={PALE} /></>, eyes: [[20, 15, 2], [28, 15, 2]], face: <path d="M21 20q3 2.500 6 0M18 28l1.500 1.500M29 27l-1.500 1.500M24 25v2" {...line} strokeWidth="1.500" /> },
  snail: { body: <><path d="M36 14V5M43 15V6" stroke="var(--accent)" strokeWidth="2.400" strokeLinecap="round" /><path d="M2 34q2-7 10-7h17V18q0-6 8-6t8 7v9q0 6-6 6z" /><circle cx="36" cy="4" r="3.300" fill={PALE} /><circle cx="43" cy="5" r="3.300" fill={PALE} /><circle cx="17" cy="19" r="14" fill={DEEP} /><path d="M17 19q3-3 4 1 0 5-5 5-7-1-6-7 1-7 8-7 9 1 9 9" fill="none" stroke={PALE} strokeWidth="2.200" strokeLinecap="round" /></>, eyes: [[36, 4, 1.6], [43, 5, 1.6]], face: <path d="M36 22q3 2 6-1" {...line} /> },
  owl: { body: <><path d="M8 34V6q0-5 6 0 10-4 20 0 6-5 6 0v28z" /><circle cx="17" cy="16" r="7" fill={PALE} /><circle cx="31" cy="16" r="7" fill={PALE} /><path d="M18 34q0-7 6-7t6 7z" fill={DEEP} /></>, eyes: [[18, 16, 3.4], [30, 16, 3.4]], face: <path d="M21.500 20h5L24 24.500z" fill="currentColor" /> },
  whale: { body: <><path d="M20 5q0-6-6-6M20 5q0-6 6-6" fill="none" stroke={PALE} strokeWidth="2.200" strokeLinecap="round" /><path d="M2 34V24C2 13 10 8 20 8c12 0 14 12 20 12q1-5-2-9 5-1 6 2 2-4 4-3 0 11-5 15-2 5-4 9z" /><path d="M4 34q0-6 7-6h16q5 0 7 6z" fill={PALE} /></>, eyes: [[11, 21, 2.3]], face: <path d="M15 25q3 2 6-1" {...line} /> },
  toast: { body: <><path d="M9 34V18C4 15 4 3 14 3h20c10 0 10 12 5 15v16z" fill={DEEP} /><path d="M12.500 34V16C8 14 8 6.500 14.500 6.500h19C40 6.500 40 14 35.500 16v18z" fill={PALE} /></>, eyes: [[19, 17, 2.2], [29, 17, 2.2]], face: <><path d="M21 22q3 3 6 0" {...line} /><path d="M13.500 21h3M31.500 21h3" stroke="var(--accent)" strokeWidth="2.600" strokeLinecap="round" /></> },
};

/** In the look's own button colours, whose contrast is already held. */
export function Buddy({ kind, asleep, className }: { kind: BuddyKind; asleep?: boolean; className?: string }) {
  const { body, face, eyes = EYES } = LOOKS[kind];
  return <svg viewBox="0 -4 48 38" className={`overflow-visible text-accent-foreground ${className ?? ""}`} aria-hidden="true">
    <g fill="var(--accent)">{body}</g>
    {asleep
      ? <g fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">{eyes.map(([x, y, size]) => <path key={x} d={`M${x - size} ${y}q${size} ${size} ${size * 2} 0`} />)}</g>
      : <g fill="currentColor">{eyes.map(([x, y, size]) => <circle key={x} cx={x} cy={y} r={size} />)}</g>}
    {face}
  </svg>;
}

/** Only its outline, for a drawing made of stars. */
export function BuddyShape({ kind, className }: { kind: BuddyKind; className: string }) {
  return <g className={className} strokeWidth="0.7"><g className="[&_*]:[fill:inherit] [&_*]:[stroke-width:inherit] [&_*]:[stroke:inherit]">{LOOKS[kind].body}</g></g>;
}

/** What can fly, each drawn in a 24 box. */
const TREATS = {
  hearts: "M12 21C5 15.500 2 12 2 8a5.300 5.300 0 0 1 10-2.500A5.300 5.300 0 0 1 22 8c0 4-3 7.500-10 13z",
  stars: "M12 2l3 6.500 7 .8-5.200 4.800 1.400 7L12 17.500 5.800 21l1.400-7L2 9.300l7-.8z",
  flowers: "M12 12c-6-2-6-9 0-9s6 7 0 9c2-6 9-6 9 0s-7 6-9 0c6 2 6 9 0 9s-6-7 0-9c-2 6-9 6-9 0s7-6 9 0z",
  notes: "M8 4l12-2v14a3.500 3 0 1 1-2.500-2.900V7l-7 1.200V18A3.500 3 0 1 1 8 15.100z",
  fish: "M2 12c4-7 11-7 15-1l5-4v10l-5-4c-4 6-11 6-15-1zM7 10a1 1 0 1 0 0 2 1 1 0 0 0 0-2z",
  carrots: "M8 8c4-3 8-1 8 3C14 17 8 21 3 22 3 17 5 11 8 8zM14 8l1-6 2 4 5-2-2 5 3 2-6 1z",
  boos: "M12 2.500a7.500 7.500 0 0 0-7.500 7.500v11l2.500-2 2.500 2 2.500-2 2.500 2 2.500-2 2.500 2V10A7.500 7.500 0 0 0 12 2.500zM9 9a1.300 1.600 0 1 1 0 3.200A1.300 1.600 0 1 1 9 9zM15 9a1.300 1.600 0 1 1 0 3.200A1.300 1.600 0 1 1 15 9z",
  bubbles: "M12 2a10 10 0 1 1 0 20 10 10 0 0 1 0-20zM12 4.500a7.500 7.500 0 1 0 0 15 7.500 7.500 0 0 0 0-15zM8 8.500l3-1.500.500 1.500-2.500 2z",
  planets: "M12 5a7 7 0 1 1 0 14 7 7 0 0 1 0-14zM1 16c6 1 15-2 21-9 2 3-13 13-21 9z",
  leaves: "M3 21C2 10 9 3 21 3c0 12-7 18-15 16l8-10L4.500 21z",
  snow: "M11 1h2v7.300l6.300-3.700 1 1.800L14 10l6.300 3.600-1 1.800L13 11.700V23h-2V11.700l-6.300 3.700-1-1.800L10 10 3.700 6.400l1-1.800L11 8.300z",
  flames: "M12 1c1 5 7 7 7 14a7 7.500 0 0 1-14 0c0-3 2-5 3-7 1 2 2 2.500 3 2.500C12 8 11 4 12 1z",
  bolts: "M14 1L4 13h6l-2 10L20 10h-7z",
  spores: "M12 6a6 6 0 1 1 0 12 6 6 0 0 1 0-12z",
  swirls: "M12 3a9 9 0 1 1-9 9h2.500a6.500 6.500 0 1 0 6.500-6.500 4.500 4.500 0 1 0 4.500 4.500H14a2 2 0 1 1-2-2z",
  drops: "M12 2c4 6 7 9 7 13a7 7 0 0 1-14 0c0-4 3-7 7-13z",
  crumbs: "M4 6l13-3 4 11-9 7-9-6z",
} as const;

/** How they fly: across, up, turn, size, wait. */
type Flight = readonly (readonly [number, number, number, number, number])[];
const BURST: Flight = [[-46, -58, -30, 16, 0], [-24, -84, 18, 20, 40], [2, -70, -12, 14, 90], [20, -92, 24, 18, 20], [40, -62, 34, 15, 70], [-8, -106, -20, 12, 120]];
const RISE: Flight = [[-14, -96, 0, 12, 0], [10, -112, 0, 18, 110], [-6, -124, 0, 10, 220], [16, -88, 0, 14, 300], [-20, -118, 0, 16, 380], [4, -104, 0, 11, 460]];
const SPRAY: Flight = [[-52, -20, -50, 12, 120], [-30, -44, -24, 15, 160], [-8, -72, -6, 13, 200], [12, -72, 6, 13, 200], [32, -44, 24, 15, 160], [44, -20, 50, 12, 120]];
const SIDE: Flight = [[-60, -18, -90, 16, 80], [-84, -32, -160, 19, 140], [-72, -52, -70, 14, 200], [-104, -14, -200, 17, 240], [-92, -60, -120, 13, 300], [-120, -38, -240, 15, 340]];
const FIRE: Flight = [[-52, -8, -84, 14, 260], [-74, -20, -78, 18, 320], [-96, -4, -92, 20, 380], [-66, 2, -96, 13, 440], [-108, -24, -80, 16, 500], [-88, -12, -88, 22, 560]];

/** Everyone answers a poke in their own way: a move (`@keyframes look-<move>` in globals.css), a treat and how it flies. */
export const ACTS: Record<BuddyKind, { move: string; ms: number; throws: keyof typeof TREATS; flight: Flight }> = {
  cat: { move: "pounce", ms: 800, throws: "fish", flight: BURST },
  bunny: { move: "bounce", ms: 900, throws: "carrots", flight: BURST },
  ghost: { move: "vanish", ms: 1400, throws: "boos", flight: RISE },
  frog: { move: "leap", ms: 850, throws: "flowers", flight: SPRAY },
  octopus: { move: "wobble", ms: 1000, throws: "bubbles", flight: RISE },
  alien: { move: "hover", ms: 1400, throws: "planets", flight: BURST },
  fox: { move: "tilt", ms: 1000, throws: "leaves", flight: SIDE },
  penguin: { move: "waddle", ms: 1100, throws: "snow", flight: SPRAY },
  dino: { move: "roar", ms: 900, throws: "flames", flight: FIRE },
  robot: { move: "glitch", ms: 800, throws: "bolts", flight: BURST },
  mushroom: { move: "grow", ms: 1000, throws: "spores", flight: SPRAY },
  cactus: { move: "dance", ms: 1200, throws: "stars", flight: BURST },
  snail: { move: "creep", ms: 1800, throws: "swirls", flight: RISE },
  owl: { move: "spin", ms: 1000, throws: "notes", flight: RISE },
  whale: { move: "dive", ms: 1300, throws: "drops", flight: SPRAY },
  toast: { move: "pop", ms: 900, throws: "crumbs", flight: BURST },
};
const actStyle = (kind: BuddyKind): CSSProperties => ({ "--move": `look-${ACTS[kind].move}`, "--move-ms": `${ACTS[kind].ms}ms` } as CSSProperties);

/** Plays its move each time `play` grows, and is still at 0. */
export function ActingBuddy({ kind, play, asleep, className }: { kind: BuddyKind; play: number; asleep?: boolean; className?: string }) {
  return <span key={play} style={play ? actStyle(kind) : undefined} className={`block ${play ? "look-act" : ""}`}><Buddy kind={kind} asleep={asleep} className={className} /></span>;
}

type Throw = { id: number; kind: BuddyKind };

const QUIET = ["All quiet. Nothing needs you.", "Still nothing. Enjoy your day!", "I’ll wake up if someone needs you."];
const SAYS_MS = 4500;

/**
 * Sits on the message box: the one chosen in Settings, or the one that came with a one of a kind look. Poked, it moves.
 * For whoever it is open to it also brings what needs them (`stores/buddy-store.ts`): it holds whose it is, and sleeps
 * when nothing does. `working`: in a session it only holds it, without a word. `quiet`: they are writing or speaking.
 * `held`: the microphone is on, and its words must not lose their box.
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
  return <div data-look-home aria-hidden={open ? undefined : true} className="pointer-events-none relative">
    {says ? <div className="absolute right-24 bottom-2 z-10 flex max-w-[calc(100%-7rem)] justify-end">
      <button type="button" onClick={bring} className="pointer-events-auto min-h-10 min-w-0 rounded-2xl rounded-br-sm border border-border bg-card px-4 py-2 text-left text-sm text-foreground outline-none hover:border-accent/60 focus-visible:ring-2 focus-visible:ring-ring"><span role="status">{says}</span></button>
    </div> : null}
    {/* Cut off only along the box's edge, so a dive goes behind it and a leap is seen whole. */}
    <div className="absolute right-9 bottom-0 -mb-px w-11 [clip-path:inset(-10rem_-10rem_0)]">
      {next ? <span aria-hidden="true" className="absolute -top-6 left-1/2 z-10 -translate-x-1/2">
        {next.source === "messages" ? <UserAvatar name={next.from} image={next.image} className="size-6 border border-border bg-card text-xs" /> : <span className="grid size-6 place-items-center rounded-pill border border-border bg-card"><TaraLogo markClassName="size-4" className="[&>span]:hidden" /></span>}
      </span> : lost && open ? <span aria-hidden="true" className="absolute -top-5 left-1/2 -translate-x-1/2 text-sm font-semibold text-muted-foreground">?</span>
        : asleep ? <span aria-hidden="true" className="absolute -top-3 -right-1 text-[10px] text-muted-foreground">z z</span> : null}
      {open
        ? <button type="button" aria-label={label} title={label} onClick={bring} className="pointer-events-auto relative block w-full cursor-pointer rounded-lg outline-none before:absolute before:-inset-x-1 before:-top-5 before:bottom-0 focus-visible:ring-2 focus-visible:ring-ring">{drawn}</button>
        : <div title={name} onClick={poke} className="pointer-events-auto cursor-pointer">{drawn}</div>}
    </div>
    {flying.map((one) => {
      const { flight, throws } = ACTS[one.kind];
      const path = TREATS[appearance.buddyThrows === "own" ? throws : appearance.buddyThrows];
      const last = flight.reduce((latest, step, index) => (step[4] >= flight[latest][4] ? index : latest), 0);
      return <div key={one.id} className="absolute right-[3.625rem] bottom-6 z-10 size-0">
        {flight.map(([x, y, turn, size, wait], index) => <svg key={index} viewBox="0 0 24 24" width={size} height={size} className="look-treat absolute" fill={index % 2 ? PALE : "var(--accent)"} fillRule="evenodd"
          style={{ left: -size / 2, top: -size / 2, "--x": `${x}px`, "--y": `${y}px`, "--turn": `${turn}deg`, "--wait": `${wait}ms` } as CSSProperties}
          onAnimationEnd={index === last ? () => setFlying((now) => now.filter((other) => other.id !== one.id)) : undefined}
        ><path d={path} /></svg>)}
      </div>;
    })}
  </div>;
}
