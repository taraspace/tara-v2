"use client";
/* eslint-disable @next/next/no-img-element -- the pictures come in two sizes already, with their own srcset */

import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import Link from "next/link";

import { ActingBuddy, ACTS, Buddy, TREATS } from "@/components/chat/buddy-drawing";
import { MarketingFooter } from "@/components/marketing/marketing-footer";
import { MarketingNav } from "@/components/marketing/marketing-nav";
import { AwsLogo, BuilderstackLogo, E2bLogo, NirvanaLogo, NvidiaLogo, PolarLogo } from "@/components/marketing/landing/partner-logos";
import { openSource, partners, repository, sampleQuestions } from "@/components/marketing/landing/platform-data";
import { BUDDIES, type BuddyKind } from "@/lib/one-look";
import { drawAir } from "./forest-air";
import { DEMOS, HERO, Leaf } from "./forest-demos";
import { LIGHTS, PICTURES, type Light, type Place } from "./forest-pictures";
import "./forest.css";

const LOGOS = { nvidia: NvidiaLogo, aws: AwsLogo, nirvana: NirvanaLogo, e2b: E2bLogo, polar: PolarLogo, builderstack: BuilderstackLogo };
const Dapple = () => <span className="dapple" aria-hidden="true" />;

/** One place in the forest. A light is loaded when it is first chosen, and then fades over the one before. */
function View({ place, light, seen, first = false }: { place: Place; light: Light; seen: readonly Light[]; first?: boolean }) {
  return <div className="view" data-place={place} aria-hidden="true">
    {seen.map((id) => <img key={id} src={PICTURES[id][place].src} srcSet={PICTURES[id][place].srcSet} sizes="(max-width: 760px) 160vw, 100vw" alt="" data-on={id === light} loading={first ? "eager" : "lazy"} fetchPriority={first ? "high" : undefined} decoding="async" />)}
    <i />
  </div>;
}

/** Puffs a flat drawing up and lights it from the top left, like the sun in the pictures. */
function Clay() {
  return <svg width="0" height="0" aria-hidden="true" className="absolute"><defs>
    <filter id="clay" x="-15%" y="-15%" width="130%" height="130%" colorInterpolationFilters="sRGB">
      <feGaussianBlur in="SourceAlpha" stdDeviation="1.7" result="puff" />
      <feDiffuseLighting in="puff" surfaceScale="4.2" diffuseConstant="1.25" lightingColor="#FFF6E2" result="light"><feDistantLight azimuth="235" elevation="48" /></feDiffuseLighting>
      <feComposite in="light" in2="SourceGraphic" operator="arithmetic" k1="1" k2="0" k3=".12" k4="0" result="lit" />
      <feSpecularLighting in="puff" surfaceScale="4" specularConstant=".55" specularExponent="22" lightingColor="#FFFFFF" result="shine"><feDistantLight azimuth="235" elevation="52" /></feSpecularLighting>
      <feComposite in="shine" in2="lit" operator="arithmetic" k1="0" k2="1" k3="1" k4="0" result="both" />
      <feComposite in="both" in2="SourceGraphic" operator="in" />
    </filter>
  </defs></svg>;
}

/** Types a request, then brings the app that answers it to the front; and so on until an app is pressed. */
function Stage({ moving, onPlay }: { moving: boolean | null; onPlay: () => void }) {
  const [app, setApp] = useState(0);
  const [answered, setAnswered] = useState(true);
  const [playing, setPlaying] = useState(true);
  const typed = useRef<HTMLSpanElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const now = useRef(0);

  const next = useCallback(function next() {
    const to = (now.current + 1) % HERO.length;
    const { ask } = HERO[to];
    let letters = 0;
    setAnswered(false);
    const type = () => {
      letters += 1;
      if (typed.current) typed.current.textContent = ask.slice(0, letters);
      if (letters < ask.length) { timer.current = setTimeout(type, 28); return; }
      timer.current = setTimeout(() => {
        now.current = to;
        setApp(to);
        setAnswered(true);
        timer.current = setTimeout(next, 3400);
      }, 350);
    };
    type();
  }, []);

  useEffect(() => {
    if (!moving) return;
    timer.current = setTimeout(next, 2600);
    return () => clearTimeout(timer.current);
  }, [moving, next]);

  const running = playing && moving === true;
  const show = (to: number) => {
    clearTimeout(timer.current);
    now.current = to;
    if (typed.current) typed.current.textContent = HERO[to].ask;
    setApp(to);
    setAnswered(true);
    setPlaying(false);
  };
  const toggle = () => {
    if (running) { show(app); return; }
    setPlaying(true);
    if (moving) next();
    else onPlay();
  };

  return <>
    <div className="stage">
      <div className="pane talk"><Dapple />
        <p className="said"><span ref={typed}>{HERO[0].ask}</span></p>
        <p className="reply" data-shown={answered}>{HERO[app].reply}</p>
        <div className="ask"><div>Ask Tara anything</div>
          <button type="button" aria-label={running ? "Pause the demo" : "Play the demo"} onClick={toggle}><svg width="14" height="14" viewBox="0 0 12 12" aria-hidden="true"><path d={running ? "M2 1h3v10H2zM7 1h3v10H7z" : "M2 1l9 5-9 5z"} fill="currentColor" /></svg></button>
        </div>
      </div>
      <div className="deck">
        {HERO.map((one, index) => {
          const behind = (index - app + HERO.length) % HERO.length;
          return <div key={one.id} className="pane card" data-behind={behind === HERO.length - 1 ? "gone" : behind > 3 ? "far" : behind} data-app={one.id} aria-hidden={behind !== 0}><Dapple />
            <div className="name"><Leaf app={one.id} width={20} />{one.name}</div>{one.screen}
          </div>;
        })}
      </div>
    </div>
    <div role="group" aria-label="Apps" className="vine">
      <svg viewBox="0 0 1160 60" preserveAspectRatio="none" aria-hidden="true">{["M0 34C90 4 170 8 260 26S440 46 540 22S740 6 850 28S1050 44 1160 14", "M0 32C90 2 170 6 260 24S440 44 540 20S740 4 850 26S1050 42 1160 12"].map((d) => <path key={d} d={d} fill="none" vectorEffect="non-scaling-stroke" strokeLinecap="round" />)}</svg>
      {HERO.map((one, index) => <button key={one.id} type="button" aria-pressed={index === app} onClick={() => show(index)}><span className="swing" style={{ "--late": `-${index * 1.3}s` } as CSSProperties}><Leaf app={one.id} width={40} /></span><span>{one.name}</span></button>)}
    </div>
  </>;
}

function BuddyOnStump({ kind, pokes, onPoke }: { kind: BuddyKind; pokes: number; onPoke: () => void }) {
  const { flight, throws } = ACTS[kind];
  return <button type="button" className="buddy" aria-label={`Poke the ${kind}`} onClick={onPoke}>
    <i aria-hidden="true" />
    {pokes ? <span key={pokes} className="treats" aria-hidden="true">{flight.map(([x, y, turn, size, wait], index) => <svg key={index} viewBox="0 0 24 24" className="look-treat" fillRule="evenodd" style={{ width: size * 2, height: size * 2, margin: -size, "--x": `${x * 1.9}px`, "--y": `${y * 1.9}px`, "--turn": `${turn}deg`, "--wait": `${wait}ms` } as CSSProperties}><path d={TREATS[throws]} /></svg>)}</span> : null}
    <ActingBuddy kind={kind} play={pokes} filter="url(#clay)" className="block w-full" />
  </button>;
}

const GROWTH = [
  "M20 40c-5-1-7-5-5-9s8-4 10 0-1 9-5 9z",
  "M20 42V24M20 28c-2-7-8-9-13-8 1 6 6 10 13 8zM20 25c1-6 6-9 12-8-1 6-5 9-12 8z",
  "M20 44V14M20 34c-3-6-9-7-14-5 2 5 8 8 14 5zM20 29c3-6 9-7 14-5-2 5-8 8-14 5zM20 21c-2-6-7-8-12-7 1 5 6 9 12 7zM20 17c1-6 4-9 9-10 1 6-3 10-9 10z",
  "M20 46V22M20 34l-8-7M20 31l8-8M20 4c8-1 13 5 11 10 6 3 5 12-2 13-3 4-14 4-17 0-8 0-10-9-4-13-2-6 4-11 12-10z",
];
const Go = () => <Link href="/chat" className="go">Open workspace</Link>;

export function ForestLanding() {
  const [light, setLight] = useState<Light>("morning");
  const [seen, setSeen] = useState<readonly Light[]>(["morning"]);
  const [buddy, setBuddy] = useState<{ kind: BuddyKind; pokes: number }>({ kind: "whale", pokes: 0 });
  // Not known until the page is in the browser. Someone who asked for less motion can still press play.
  const [moving, setMoving] = useState<boolean | null>(null);
  const air = useRef<HTMLCanvasElement>(null);
  const wanted = useRef<Light>("morning");

  useEffect(() => {
    const less = matchMedia("(prefers-reduced-motion: reduce)");
    const follow = () => setMoving(!less.matches);
    follow();
    less.addEventListener("change", follow);
    return () => less.removeEventListener("change", follow);
  }, []);
  // globals.css keeps everything still until the chat has loaded; there is no chat here, and Buddy's move needs this.
  useEffect(() => {
    document.documentElement.dataset.booted = "";
    return () => { delete document.documentElement.dataset.booted; };
  }, []);
  useEffect(() => (air.current && moving !== null ? drawAir(air.current, light, moving) : undefined), [light, moving]);

  const choose = (to: Light) => {
    wanted.current = to;
    const top = new Image();
    top.sizes = "100vw";
    top.srcset = PICTURES[to].wide.srcSet;
    // Fades only once the picture is here, and only if nothing else was pressed meanwhile.
    void top.decode().catch(() => {}).then(() => {
      if (wanted.current !== to) return;
      setSeen((all) => (all.includes(to) ? all : [...all, to]));
      requestAnimationFrame(() => setLight(to));
    });
  };
  const meet = (kind: BuddyKind) => setBuddy((was) => ({ kind, pokes: was.pokes + 1 }));
  const view = { light, seen };

  return <div className="forest" data-light={light} data-moving={moving === true}>
    <Clay />
    <MarketingNav over />
    <main>
      <section className="hero"><View place="wide" first {...view} /><canvas ref={air} aria-hidden="true" />
        <div className="inner">
          <div className="first"><h1>A place to follow <em>your questions.</em></h1><div><p className="lead">For students and researchers. Ask Tara, and it does the work in the apps beside your chat.</p><Go /></div></div>
          <Stage moving={moving} onPlay={() => setMoving(true)} />
        </div>
      </section>

      <section className="see" aria-labelledby="see-heading"><View place="floor" {...view} />
        <div className="inner"><div className="heads"><h2 id="see-heading">See it work</h2><p className="tiny">Drawn examples of the real apps</p></div>
          <div className="demos">{DEMOS.map((demo) => <article key={demo.title}><div className="pane"><Dapple />{demo.scene}</div><h3>{demo.title}</h3><p>{demo.body}</p></article>)}</div>
        </div>
      </section>

      <section className="lsi" aria-labelledby="lsi-heading"><View place="up" {...view} />
        <div className="inner"><div><h2 id="lsi-heading">Research with everyone else’s questions</h2><p className="lead">LSI is our public research library. Every finding in it answers a question somebody asked. Pick one still waiting, and help it grow with Tara.</p><Link href="/chat" className="go">Open LSI in your workspace</Link></div>
          <div className="grow"><svg className="stalk" viewBox="0 0 40 460" preserveAspectRatio="none" aria-hidden="true"><path d="M20 460C6 400 32 350 18 290S28 180 16 120S26 40 20 0" fill="none" strokeLinecap="round" vectorEffect="non-scaling-stroke" /></svg>
            <div className="pane found"><Dapple /><span>A finding, in full leaf</span><strong>Short breaks helped readers recall more</strong><span>Answers: do breaks help when you read for a long time?</span></div>
            <h3>Buds still waiting for an answer</h3>
            <ul>{sampleQuestions.map((item) => <li key={item.question}><svg width="30" height="30" viewBox="0 0 30 30" aria-hidden="true"><path d="M2 15H11" /><path d="M10 15C14 6 23 7 28 13C24 21 15 23 10 15Z" /><path d="M10 15C16 12 22 12 28 13C24 21 15 23 10 15Z" /></svg><span>{item.question}</span><small>{item.field}</small></li>)}</ul>
            <p className="tiny">Examples of what a finding and a question look like</p>
          </div>
        </div>
      </section>

      <section className="yours" aria-labelledby="yours-heading">
        <div className="stump"><View place="stump" {...view} />
          <div className="inner"><h2 id="yours-heading">Make it yours</h2><p className="lead">Pick the light, and this whole page follows. Your workspace has sixteen palettes to choose from, and any corners you like.</p>
            <div role="group" aria-label="Light" className="lights">{LIGHTS.map(({ id, name }) => <button key={id} type="button" aria-pressed={id === light} onClick={() => choose(id)}><img src={PICTURES[id].wide.small} alt="" loading="lazy" />{name}</button>)}</div>
          </div>
          <BuddyOnStump kind={buddy.kind} pokes={buddy.pokes} onPoke={() => meet(buddy.kind)} />
        </div>
        <div className="inner meet"><div><h3>Meet Buddy</h3><p>It sleeps until someone needs you. Then it brings one thing at a time. Give it a poke, or choose another of the sixteen. Each has its own move and its own treat.</p></div>
          <div role="group" aria-label="Buddies" className="stones">{BUDDIES.map((kind) => <button key={kind} type="button" aria-label={`Meet the ${kind}`} aria-pressed={kind === buddy.kind} onClick={() => meet(kind)}><Buddy kind={kind} filter="url(#clay)" className="block w-full" /></button>)}</div>
        </div>
      </section>

      <section className="inner open" aria-labelledby="open-heading"><div className="heads"><h2 id="open-heading">Built where you can see it</h2><a href={repository} target="_blank" rel="noreferrer">Read the code on GitHub</a></div>
        <div className="opens">{openSource.map((item, index) => <div key={item.title}><svg width="46" height="52" viewBox="0 0 40 48" aria-hidden="true"><path d={GROWTH[index]} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" /></svg><h3>{item.title}</h3><p>{item.body}</p></div>)}</div>
        <div className="powered"><p>Powered by</p><ul>{partners.map((partner) => { const Logo = LOGOS[partner.logo]; return <li key={partner.key}><a href={partner.href} target="_blank" rel="noreferrer" aria-label={partner.name}><Logo className="h-6 w-auto" /></a></li>; })}</ul></div>
      </section>

      <section className="end"><View place="wide" {...view} /><div className="inner"><Buddy kind={buddy.kind} filter="url(#clay)" className="block w-36" /><h2>What are you curious about?</h2><Go /></div></section>
    </main>
    <MarketingFooter />
  </div>;
}
