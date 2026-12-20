"use client";

import { Check, Dices } from "lucide-react";
import { useSyncExternalStore } from "react";
import { useTheme } from "next-themes";

import { SectionHeading } from "@/components/settings/section-heading";
import { Button } from "@tara/ui/ui/button";
import {
  ACCENT_PRESETS,
  DEFAULT_APPEARANCE,
  BACKDROP_OPTIONS,
  BORDER_OPTIONS,
  EXOTIC_PALETTES,
  COMPOSER_SHAPES,
  COMPOSER_SIZES,
  COMPOSER_STYLES,
  LAYOUT_OPTIONS,
  SURFACE_OPTIONS,
  FONT_OPTIONS,
  PALETTE_OPTIONS,
  RADIUS_OPTIONS,
  getAppearanceServerSnapshot,
  getAppearanceSnapshot,
  resetStoredAppearance,
  setStoredAppearance,
  subscribeAppearance,
  surprise,
  type AccentId,
  type Appearance,
  type FontId,
  type PaletteId,
  type RadiusId,
} from "@/lib/appearance";

const fieldset = "space-y-3";
const legend = "text-[15px] font-medium";
const hint = "text-[13px] text-muted-foreground";
const picked = "relative has-checked:border-ring has-checked:bg-muted has-focus-visible:ring-2 has-focus-visible:ring-ring";

const subscribeTheme = () => () => {};

export function AppearanceSection() {
  const { theme, setTheme } = useTheme();
  const mounted = useSyncExternalStore(subscribeTheme, () => true, () => false);
  const appearance = useSyncExternalStore(subscribeAppearance, getAppearanceSnapshot, getAppearanceServerSnapshot);

  const choose = <K extends keyof Appearance>(key: K, value: Appearance[K]) => {
    setStoredAppearance({ ...appearance, [key]: value });
  };

  const reset = () => resetStoredAppearance();

  const changed = JSON.stringify(appearance) !== JSON.stringify(DEFAULT_APPEARANCE);

  return <section aria-label="Appearance" className="space-y-8">
    <SectionHeading title="Appearance" description="Make Tara feel at home on your device." />
    <fieldset className={fieldset}>
      <legend className={legend}>Color theme</legend>
      <p className={hint}>Choose a theme, or follow your device settings.</p>
      <div className="grid grid-cols-3 gap-2">
        {(["light", "dark", "system"] as const).map((value) => <label key={value} className={`flex min-h-16 cursor-pointer items-center justify-center rounded-lg border border-border px-2 ${picked}`}>
          <input type="radio" name="settings-theme" value={value} checked={mounted && theme === value} onChange={() => setTheme(value)} className="sr-only" />
          <span className="text-[15px] font-medium capitalize">{value}</span>
        </label>)}
      </div>
    </fieldset>
    <fieldset className={fieldset}>
      <legend className={legend}>Palette</legend>
      <p className={hint}>The full palette behind everything. Cocoa is the Tara default.</p>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <PaletteCard id="cocoa" label="Cocoa" swatch="linear-gradient(135deg, #17110F 50%, #FFFFFF 50%)" chosen={appearance.palette} onChoose={(id) => choose("palette", id)} />
        {PALETTE_OPTIONS.map((preset) => <PaletteCard key={preset.id} {...preset} chosen={appearance.palette} onChoose={(id) => choose("palette", id)} />)}
      </div>
      <p className={`${hint} pt-2`}>Weird and wonderful: a CRT terminal, an architect&apos;s blueprint, 1980s mall neon, the deep sea, a matcha latte, Martian dust, yesterday&apos;s paper.</p>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {EXOTIC_PALETTES.map((preset) => <PaletteCard key={preset.id} {...preset} chosen={appearance.palette} onChoose={(id) => choose("palette", id)} />)}
      </div>
    </fieldset>
    <fieldset className={fieldset}>
      <legend className={legend}>Accent color</legend>
      <p className={hint}>Buttons, highlights and the sidebar mark follow this color.</p>
      <div role="radiogroup" aria-label="Accent color" className="flex flex-wrap gap-2.5">
        <AccentSwatch
          label="Default"
          selected={appearance.accent === "default"}
          onSelect={() => void choose("accent", "default" satisfies AccentId)}
          swatch="linear-gradient(135deg, #F0A272 50%, #3457D5 50%)"
        />
        {ACCENT_PRESETS.map((preset) => <AccentSwatch
          key={preset.id}
          label={preset.label}
          selected={appearance.accent === preset.id}
          onSelect={() => void choose("accent", preset.id)}
          swatch={preset.swatch}
        />)}
      </div>
    </fieldset>
    <fieldset className={fieldset}>
      <legend className={legend}>Corners</legend>
      <p className={hint}>How round buttons, cards and bubbles are.</p>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {RADIUS_OPTIONS.map((option) => <label key={option.id} className={`flex cursor-pointer items-center gap-2.5 rounded-lg border border-border px-3 py-2.5 ${picked}`}>
          <input type="radio" name="settings-radius" value={option.id} checked={appearance.radius === option.id} onChange={() => void choose("radius", option.id satisfies RadiusId)} className="sr-only" />
          <span aria-hidden="true" className="size-6 shrink-0 border-2 border-accent bg-muted" style={{ borderRadius: option.value }} />
          <span className="text-[15px] font-medium">{option.label}</span>
        </label>)}
      </div>
    </fieldset>
    <fieldset className={fieldset}>
      <legend className={legend}>Font</legend>
      <p className={hint}>The typeface Tara uses across the app.</p>
      <div className="grid gap-2 sm:grid-cols-3">
        {FONT_OPTIONS.map((option) => <label key={option.id} className={`flex cursor-pointer items-center gap-3 rounded-lg border border-border px-3 py-2.5 ${picked}`}>
          <input type="radio" name="settings-font" value={option.id} checked={appearance.font === option.id} onChange={() => void choose("font", option.id satisfies FontId)} className="sr-only" />
          <span aria-hidden="true" className="text-2xl leading-none" style={option.stack ? { fontFamily: option.stack } : undefined}>Ag</span>
          <span><span className="block text-[15px] font-medium">{option.label}</span><span className="block text-xs text-muted-foreground">{option.hint}</span></span>
        </label>)}
      </div>
    </fieldset>
    <fieldset className={fieldset}>
      <legend className={legend}>Chat area</legend>
      <p className={hint}>The sidebar and the chat beside it. Glass and Clear let the backdrop show through.</p>
      <p className="pt-1 text-[13px] font-medium">Surface</p>
      <div className="grid grid-cols-3 gap-2">
        {SURFACE_OPTIONS.map((option) => <label key={option.id} className={`flex cursor-pointer flex-col rounded-lg border border-border px-3 py-2.5 ${picked}`}>
          <input type="radio" name="settings-surface" value={option.id} checked={appearance.surface === option.id} onChange={() => void choose("surface", option.id)} className="sr-only" />
          <span className="text-[15px] font-medium">{option.label}</span><span className="text-xs text-muted-foreground">{option.hint}</span>
        </label>)}
      </div>
      <p className="pt-1 text-[13px] font-medium">Backdrop <span className="font-normal text-muted-foreground">(shown behind Glass and Clear; press Alt+B to change it from anywhere)</span></p>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
        {BACKDROP_OPTIONS.map((option) => <label key={option.id} className={`flex cursor-pointer items-center gap-2 rounded-lg border border-border px-2.5 py-2 ${picked}`}>
          <input type="radio" name="settings-backdrop" value={option.id} checked={appearance.backdrop === option.id} onChange={() => void choose("backdrop", option.id)} className="sr-only" />
          <span aria-hidden="true" className="size-6 shrink-0 rounded-md border border-border" style={{ background: option.swatch }} />
          <span className="text-sm font-medium">{option.label}</span>
        </label>)}
      </div>
      <p className="pt-1 text-[13px] font-medium">Borders</p>
      <div className="grid grid-cols-3 gap-2">
        {BORDER_OPTIONS.map((option) => <label key={option.id} className={`flex cursor-pointer items-center justify-center rounded-lg border border-border px-3 py-2.5 ${picked}`}>
          <input type="radio" name="settings-borders" value={option.id} checked={appearance.borders === option.id} onChange={() => void choose("borders", option.id)} className="sr-only" />
          <span className="text-[15px] font-medium">{option.label}</span>
        </label>)}
      </div>
      <p className="pt-1 text-[13px] font-medium">Layout</p>
      <div className="grid grid-cols-2 gap-2">
        {LAYOUT_OPTIONS.map((option) => <label key={option.id} className={`flex cursor-pointer flex-col rounded-lg border border-border px-3 py-2.5 ${picked}`}>
          <input type="radio" name="settings-layout" value={option.id} checked={appearance.layout === option.id} onChange={() => void choose("layout", option.id)} className="sr-only" />
          <span className="text-[15px] font-medium">{option.label}</span><span className="text-xs text-muted-foreground">{option.hint}</span>
        </label>)}
      </div>
    </fieldset>
    <fieldset className="space-y-2.5">
      <legend className="pb-1 text-sm font-medium">Message box</legend>
      {([["Style", "composerStyle", COMPOSER_STYLES], ["Corners", "composerShape", COMPOSER_SHAPES], ["Size", "composerSize", COMPOSER_SIZES]] as const).map(([title, key, options]) => <div key={key} className="space-y-1.5">
        <p className="text-[13px] font-medium">{title}</p>
        <div className="grid grid-cols-3 gap-2">
          {options.map((option) => <label key={option.id} className={`flex cursor-pointer items-center justify-center rounded-lg border border-border px-3 py-2.5 ${picked}`}>
            <input type="radio" name={`settings-${key}`} value={option.id} checked={appearance[key] === option.id} onChange={() => void choose(key, option.id as never)} className="sr-only" />
            <span className="text-[15px] font-medium">{option.label}</span>
          </label>)}
        </div>
      </div>)}
    </fieldset>
    <div className="rounded-xl border border-border bg-card p-4" aria-label="Preview">
      <p className="mb-3 text-xs font-medium tracking-wide text-muted-foreground uppercase">Preview</p>
      <div className="flex items-center gap-3">
        <span className="inline-flex h-9 items-center rounded-lg bg-accent px-4 text-sm font-medium text-accent-foreground">Send</span>
        <span className="inline-flex min-h-9 flex-1 items-center rounded-lg bg-muted px-3 text-sm text-muted-foreground">Tara answers in your style</span>
      </div>
    </div>
    <div className="flex flex-wrap gap-2">
      <Button type="button" variant="accent" size="sm" onClick={() => setStoredAppearance(surprise(appearance))}><Dices aria-hidden="true" />Surprise me</Button>
      <Button type="button" variant="outline" size="sm" disabled={!changed} onClick={reset}>Reset to defaults</Button>
    </div>
  </section>;
}

function PaletteCard({ id, label, swatch, chosen, onChoose }: { id: PaletteId; label: string; swatch: string; chosen: PaletteId; onChoose: (id: PaletteId) => void }) {
  return <label className={`flex cursor-pointer items-center gap-2.5 rounded-lg border border-border px-3 py-2.5 ${picked}`}>
    <input type="radio" name="settings-palette" value={id} checked={chosen === id} onChange={() => onChoose(id)} className="sr-only" />
    <span aria-hidden="true" className="size-8 shrink-0 rounded-lg border border-border" style={{ background: swatch }} />
    <span className="text-[15px] font-medium">{label}</span>
  </label>;
}

function AccentSwatch({ label, selected, onSelect, swatch }: { label: string; selected: boolean; onSelect: () => void; swatch: string }) {
  return <button
    type="button"
    role="radio"
    aria-checked={selected}
    aria-label={`${label} accent`}
    title={`${label} accent`}
    onClick={onSelect}
    className="flex size-11 cursor-pointer items-center justify-center rounded-full border border-border transition-transform hover:scale-105 focus-visible:outline-2 focus-visible:outline-ring aria-checked:border-2 aria-checked:border-ring"
    style={{ background: swatch }}
  >
    {selected ? <Check className="size-4 text-white drop-shadow-[0_1px_2px_rgb(0_0_0/0.8)]" aria-hidden="true" /> : null}
  </button>;
}
