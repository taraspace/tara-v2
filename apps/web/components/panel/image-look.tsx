"use client";

import { useState, type CSSProperties } from "react";
import { Check, Wand2 } from "lucide-react";

import { RANGES, type Range } from "@/lib/images/client";
import { changed, NEUTRAL, PRESETS, type Look } from "@/lib/images/look";
import { Button } from "@tara/ui/ui/button";

/** One slider with its value. Double-click the name to put it back to `rest`. */
export function Slide({ label, value, min, max, step = 1, rest, onChange, show }: {
  label: string; value: number; min: number; max: number; step?: number; rest?: number; onChange: (value: number) => void; show?: string;
}) {
  // The filled part grows from the resting point, so a dial at rest shows an empty track.
  const part = (at: number) => ((Math.min(max, Math.max(min, at)) - min) / (max - min)) * 100;
  const from = part(rest ?? min), to = part(value);
  const track = { "--track": `linear-gradient(to right, var(--slide-rest) ${Math.min(from, to)}%, var(--accent) ${Math.min(from, to)}% ${Math.max(from, to)}%, var(--slide-rest) ${Math.max(from, to)}%)` } as CSSProperties;
  return (
    <label className="grid grid-cols-[5.5rem_minmax(0,1fr)_3rem] items-center gap-x-2 text-xs text-muted-foreground @2xl:grid-cols-[1fr_auto]">
      <span className="truncate" title={rest === undefined ? undefined : "Double-click to reset"} onDoubleClick={rest === undefined ? undefined : () => onChange(rest)}>
        {label}
      </span>
      <input type="range" min={min} max={max} step={step} value={value} aria-label={label} onChange={(event) => onChange(Number(event.target.value))} style={track} className={`${RANGE} @2xl:order-last @2xl:col-span-2 @2xl:h-7`} />
      <span className={`text-right tabular-nums ${rest !== undefined && value !== rest ? "font-medium text-foreground" : ""}`}>{show ?? value}</span>
    </label>
  );
}

/** A thin round track with a white knob, the same in every browser. The input itself stays tall enough for a finger. */
const RANGE = "h-9 w-full cursor-pointer appearance-none rounded-full bg-transparent outline-none [--slide-rest:color-mix(in_oklab,var(--foreground)_16%,transparent)] focus-visible:ring-2 focus-visible:ring-ring "
  + "[&::-webkit-slider-runnable-track]:h-1.5 [&::-webkit-slider-runnable-track]:rounded-full [&::-webkit-slider-runnable-track]:[background:var(--track)] "
  + "[&::-webkit-slider-thumb]:-mt-[7px] [&::-webkit-slider-thumb]:size-5 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border-[3px] [&::-webkit-slider-thumb]:border-accent [&::-webkit-slider-thumb]:bg-white [&::-webkit-slider-thumb]:shadow-sm "
  + "[&::-moz-range-track]:h-1.5 [&::-moz-range-track]:rounded-full [&::-moz-range-track]:[background:var(--track)] "
  + "[&::-moz-range-thumb]:size-3.5 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-[3px] [&::-moz-range-thumb]:border-accent [&::-moz-range-thumb]:bg-white";

/** A round colour well that opens the browser's own picker. */
export function Swatch({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return <input type="color" value={value} title={label} aria-label={label} onChange={(event) => onChange(event.target.value)} className="size-10 shrink-0 cursor-pointer appearance-none rounded-full border-0 bg-transparent p-1.5 outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-moz-color-swatch]:rounded-full [&::-moz-color-swatch]:border-2 [&::-moz-color-swatch]:border-foreground/25 [&::-webkit-color-swatch]:rounded-full [&::-webkit-color-swatch]:border-2 [&::-webkit-color-swatch]:border-foreground/25 [&::-webkit-color-swatch-wrapper]:p-0" />;
}

type Dial = Exclude<keyof Look, "colours" | "auto" | "mono" | "sepia">;
type Row = [Dial, string, number, number, number?, string?];
const LIGHT: Row[] = [
  ["exposure", "Exposure", -3, 3, 0.1], ["contrast", "Contrast", -100, 100], ["brightness", "Brightness", -100, 100], ["highlights", "Highlights", -100, 100],
  ["shadows", "Shadows", -100, 100], ["whites", "Whites", -100, 100], ["blacks", "Blacks", -100, 100],
];
const COLOUR: Row[] = [
  ["temperature", "Temperature", -100, 100], ["tint", "Tint", -100, 100], ["vibrance", "Vibrance", -100, 100], ["saturation", "Saturation", -100, 100],
  ["hue", "Hue", -180, 180, 1, "°"],
];
const DETAIL: Row[] = [["sharpen", "Sharpen", 0, 200], ["blur", "Blur", 0, 40, 0.5, " px"], ["vignette", "Vignette", 0, 100]];
const SECTIONS = [["light", "Light"], ["colour", "Colour"], ["one", "One colour"], ["detail", "Detail"]] as const;
const NAMES: Record<Range, string> = { red: "Reds", orange: "Oranges", yellow: "Yellows", green: "Greens", cyan: "Cyans", blue: "Blues", purple: "Purples", magenta: "Magentas" };

/** The photo sliders. They do the same as Tara's `adjust_picture`, and nothing is changed for good before Apply. */
export function LookPanel({ look, onLook, onApply }: { look: Look; onLook: (look: Look) => void; onApply: () => void }) {
  const [section, setSection] = useState<(typeof SECTIONS)[number][0]>("light");
  const [range, setRange] = useState<Range>("red");
  const one = look.colours[range] ?? { hue: 0, saturation: 0, lightness: 0 };
  const rows = (list: Row[]) => list.map(([id, label, min, max, step, unit = ""]) => (
    <Slide key={id} label={label} value={look[id]} min={min} max={max} step={step} rest={0} show={`${min < 0 && look[id] > 0 ? "+" : ""}${look[id]}${unit}`} onChange={(value) => onLook({ ...look, [id]: value })} />
  ));
  const same = (preset: Partial<Look>) => JSON.stringify({ ...NEUTRAL, ...preset }) === JSON.stringify(look);
  const chip = (label: string, on: boolean, onClick: () => void, icon?: React.ReactNode) => (
    <Button key={label} type="button" size="sm" variant={on ? "accent" : "outline"} aria-pressed={on} className="h-10 shrink-0 rounded-full px-3 @2xl:rounded-md" onClick={onClick}>{icon}{label}</Button>
  );
  return <>
    <div className="-mx-3 flex gap-1 overflow-x-auto px-3 py-1 [scrollbar-width:none] @2xl:mx-0 @2xl:flex-wrap @2xl:overflow-visible @2xl:p-0" role="group" aria-label="Quick looks">
      {chip("Auto", look.auto === 1, () => onLook({ ...look, auto: look.auto ? 0 : 1 }), <Wand2 aria-hidden="true" />)}
      {PRESETS.map((preset) => chip(preset.label, same(preset.look), () => onLook(same(preset.look) ? NEUTRAL : { ...NEUTRAL, ...preset.look })))}
    </div>
    <div className="grid grid-cols-4 gap-0.5 rounded-lg bg-muted p-0.5" role="group" aria-label="Sliders">
      {SECTIONS.map(([id, label]) => <Button key={id} type="button" size="sm" variant={section === id ? "outline" : "ghost"} aria-pressed={section === id} className="h-10 px-1 text-xs" onClick={() => setSection(id)}>{label}</Button>)}
    </div>
    <div className="flex flex-col gap-1.5">
      {section === "light" ? rows(LIGHT) : section === "colour" ? rows(COLOUR) : section === "detail" ? rows(DETAIL) : <>
        <div className="-mx-3 flex gap-1 overflow-x-auto px-3 py-1 [scrollbar-width:none] @2xl:mx-0 @2xl:flex-wrap @2xl:overflow-visible @2xl:p-0 @2xl:pb-1">{RANGES.map((id) => chip(NAMES[id], id === range, () => setRange(id)))}</div>
        {(["hue", "saturation", "lightness"] as const).map((id) => (
          <Slide key={id} label={id[0]!.toUpperCase() + id.slice(1)} value={one[id]} min={-100} max={100} rest={0} onChange={(value) => onLook({ ...look, colours: { ...look.colours, [range]: { ...one, [id]: value } } })} />
        ))}
      </>}
    </div>
    <div className="flex gap-2">
      <Button type="button" variant="accent" className="h-10" disabled={!changed(look)} onClick={onApply}><Check aria-hidden="true" />Apply</Button>
      <Button type="button" variant="outline" className="h-10" disabled={!changed(look)} onClick={() => onLook(NEUTRAL)}>Reset</Button>
    </div>
  </>;
}
