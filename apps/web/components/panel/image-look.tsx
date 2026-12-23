"use client";

import { useState } from "react";
import { Check, Wand2 } from "lucide-react";

import { RANGES, type Range } from "@/lib/images/client";
import { changed, NEUTRAL, PRESETS, type Look } from "@/lib/images/look";
import { Button } from "@tara/ui/ui/button";

/** One slider with its value. Double-click the name to put it back to `rest`. */
export function Slide({ label, value, min, max, step = 1, rest, onChange, show }: {
  label: string; value: number; min: number; max: number; step?: number; rest?: number; onChange: (value: number) => void; show?: string;
}) {
  return (
    <label className="flex flex-col text-xs text-muted-foreground">
      <span className="flex justify-between" title={rest === undefined ? undefined : "Double-click to reset"} onDoubleClick={rest === undefined ? undefined : () => onChange(rest)}>
        <span>{label}</span><span className={`tabular-nums ${rest !== undefined && value !== rest ? "font-medium text-foreground" : ""}`}>{show ?? value}</span>
      </span>
      <input type="range" min={min} max={max} step={step} value={value} aria-label={label} onChange={(event) => onChange(Number(event.target.value))} className="h-7 w-full accent-primary" />
    </label>
  );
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
    <Button key={label} type="button" size="sm" variant={on ? "accent" : "outline"} aria-pressed={on} className="h-10" onClick={onClick}>{icon}{label}</Button>
  );
  return <>
    <div className="flex flex-wrap gap-1" role="group" aria-label="Quick looks">
      {chip("Auto", look.auto === 1, () => onLook({ ...look, auto: look.auto ? 0 : 1 }), <Wand2 aria-hidden="true" />)}
      {PRESETS.map((preset) => chip(preset.label, same(preset.look), () => onLook(same(preset.look) ? NEUTRAL : { ...NEUTRAL, ...preset.look })))}
    </div>
    <div className="grid grid-cols-4 gap-0.5 rounded-lg bg-muted p-0.5" role="group" aria-label="Sliders">
      {SECTIONS.map(([id, label]) => <Button key={id} type="button" size="sm" variant={section === id ? "outline" : "ghost"} aria-pressed={section === id} className="h-10 px-1 text-xs" onClick={() => setSection(id)}>{label}</Button>)}
    </div>
    <div className="flex flex-col gap-1.5">
      {section === "light" ? rows(LIGHT) : section === "colour" ? rows(COLOUR) : section === "detail" ? rows(DETAIL) : <>
        <div className="flex flex-wrap gap-1 pb-1">{RANGES.map((id) => chip(NAMES[id], id === range, () => setRange(id)))}</div>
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
