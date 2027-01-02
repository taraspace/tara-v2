"use client";

import { Ban, Check, Dices } from "lucide-react";
import { useState, useSyncExternalStore } from "react";
import { useTheme } from "next-themes";

import { SectionHeading } from "@/components/settings/section-heading";
import { ActingBuddy } from "@/components/chat/buddy-drawing";
import { BUDDY_SOURCES, lookOf } from "@/lib/buddy";
import { buddyClient, useBuddyStore } from "@/stores/buddy-store";
import { PICTURES } from "@/components/marketing/landing/forest/forest-pictures";
import { changeLook } from "@/components/workspace/look-keys";
import { Button } from "@tara/ui/ui/button";
import { Input } from "@tara/ui/ui/input";
import { BUDDIES, type BuddyKind } from "@/lib/one-look";
import {
  ACCENT_PRESETS,
  DEFAULT_APPEARANCE,
  BACKDROP_OPTIONS,
  BORDER_OPTIONS,
  BUDDY_NAME_MAX,
  EXOTIC_PALETTES,
  COMPOSER_SIZES,
  COMPOSER_STYLES,
  LAYOUT_OPTIONS,
  SURFACE_OPTIONS,
  THROWS_OPTIONS,
  FONT_OPTIONS,
  PALETTE_OPTIONS,
  RADIUS_OPTIONS,
  SCENES,
  freshLook,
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

/** Which apps the buddy may bring things from. Only for whoever it is open to; kept with the account. */
function BuddyBrings() {
  const now = useBuddyStore((state) => state.now);
  const appearance = useSyncExternalStore(subscribeAppearance, getAppearanceSnapshot, getAppearanceServerSnapshot);
  const [problem, setProblem] = useState(false);
  if (!now || appearance.buddy === "off") return null;
  const quiet = now.look?.quiet ?? [];
  const set = (id: string, on: boolean) => {
    setProblem(false);
    buddyClient.choose(lookOf(appearance, on ? quiet.filter((other) => other !== id) : [...quiet, id]))
      .then(() => useBuddyStore.getState().refresh(), () => setProblem(true));
  };
  return <div className="space-y-1 pt-1">
    <p className="text-[13px] font-medium">Brings you</p>
    {BUDDY_SOURCES.map(({ id, label }) => <label key={id} className="flex min-h-10 cursor-pointer items-center gap-3 text-sm">
      <input type="checkbox" checked={!quiet.includes(id)} onChange={(event) => set(id, event.target.checked)} className="size-4 accent-accent" />{label}
    </label>)}
    {problem ? <p role="alert" className="text-sm text-destructive">That could not be saved. Try again.</p> : null}
  </div>;
}

export function AppearanceSection() {
  const { theme, setTheme } = useTheme();
  const mounted = useSyncExternalStore(subscribeTheme, () => true, () => false);
  const appearance = useSyncExternalStore(subscribeAppearance, getAppearanceSnapshot, getAppearanceServerSnapshot);

  // Picking one shows what it does.
  const [acting, setActing] = useState<{ kind: BuddyKind; count: number } | null>(null);

  const choose = <K extends keyof Appearance>(key: K, value: Appearance[K]) => {
    // The forest covers these, so choosing one means the person wants their own look back.
    const own = key === "palette" || key === "surface" || key === "backdrop" || key === "borders";
    setStoredAppearance({ ...appearance, ...(own ? { scene: "off" } : {}), [key]: value });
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
      <legend className={legend}>Forest</legend>
      <p className={hint}>A real-looking forest behind your whole workspace, with light and shadow. Works with Flat and Floating. Your own look is kept, and Off brings it back.</p>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        {([{ id: "off", label: "Off" }, ...SCENES] as const).map((scene) => <label key={scene.id} className={`flex cursor-pointer flex-col gap-2 rounded-lg border border-border p-1.5 pb-2 ${picked}`}>
          <input type="radio" name="settings-scene" value={scene.id} checked={appearance.scene === scene.id} onChange={() => choose("scene", scene.id)} className="sr-only" />
          {scene.id === "off" ? <span aria-hidden="true" className="grid h-16 w-full place-items-center rounded-md bg-muted"><Ban className="size-5 text-muted-foreground" /></span>
            // eslint-disable-next-line @next/next/no-img-element -- already a small picture
            : <img src={PICTURES[scene.id].wide.small} alt="" loading="lazy" className="h-16 w-full rounded-md object-cover" />}
          <span className="text-center text-sm font-medium">{scene.label}</span>
        </label>)}
      </div>
    </fieldset>
    <fieldset className={fieldset}>
      <legend className={legend}>Palette</legend>
      <p className={hint}>The full palette behind everything. Mono is the Tara default.</p>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <PaletteCard id="mono" label="Mono" swatch="linear-gradient(135deg, #0A0A0A 50%, #FFFFFF 50%)" chosen={appearance.palette} onChoose={(id) => choose("palette", id)} />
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
          swatch="linear-gradient(135deg, #EDEDED 50%, #141414 50%)"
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
      <legend className={legend}>Buddy</legend>
      <p className={hint}>A little friend who sits on your message box. Each does its own thing when poked. It wears your accent color.</p>
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
        {(["look", "off", ...BUDDIES] as const).map((id) => <label key={id} className={`flex cursor-pointer flex-col items-center justify-end gap-1.5 rounded-lg border border-border px-1 pt-3 pb-2 ${picked}`}>
          <input type="radio" name="settings-buddy" value={id} checked={appearance.buddy === id} onChange={() => setStoredAppearance({ ...appearance, buddy: id, buddyHidden: false })} onClick={() => { if (id !== "look" && id !== "off") setActing((now) => ({ kind: id, count: (now?.count ?? 0) + 1 })); }} className="sr-only" />
          {id === "look" ? <Dices className="mb-1 size-6" aria-hidden="true" /> : id === "off" ? <Ban className="mb-1 size-6 text-muted-foreground" aria-hidden="true" /> : <ActingBuddy kind={id} play={acting?.kind === id ? acting.count : 0} className="block w-11" />}
          <span className="text-center text-xs font-medium capitalize">{id === "look" ? "Surprise" : id === "off" ? "Nobody" : id}</span>
        </label>)}
      </div>
      {appearance.buddyHidden && appearance.buddy !== "off" ? <p className={`${hint} flex flex-wrap items-center gap-x-3 gap-y-1`}>You closed it, so it only comes when something needs you.
        <Button type="button" variant="outline" size="sm" onClick={() => choose("buddyHidden", false)}>Keep it on the box</Button></p> : null}
      <BuddyBrings />
      {appearance.buddy === "look" ? <p className={hint}>Each One of a kind backdrop (Alt+B) brings its own.</p> : null}
      {appearance.buddy === "off" ? null : <>
        <label className="block space-y-1.5 pt-1"><span className="block text-[13px] font-medium">Name</span>
          <Input value={appearance.buddyName} maxLength={BUDDY_NAME_MAX} placeholder="Give it a name" autoComplete="off" onChange={(event) => choose("buddyName", event.target.value)} className="max-w-64" />
        </label>
        <p className="pt-1 text-[13px] font-medium">Throws when poked</p>
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
          {THROWS_OPTIONS.map((option) => <label key={option.id} className={`flex cursor-pointer items-center justify-center rounded-lg border border-border px-2 py-2.5 ${picked}`}>
            <input type="radio" name="settings-throws" value={option.id} checked={appearance.buddyThrows === option.id} onChange={() => choose("buddyThrows", option.id)} className="sr-only" />
            <span className="text-sm font-medium">{option.label}</span>
          </label>)}
        </div>
      </>}
    </fieldset>
    <fieldset className={fieldset}>
      <legend className={legend}>Corners</legend>
      <p className={hint}>How round everything is: buttons, cards, the message box, apps and profile pictures.</p>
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
      <p className="pt-1 text-[13px] font-medium">Backdrop <span className="font-normal text-muted-foreground">(shown behind Glass and Clear; press Alt+B anywhere for one nobody else has)</span></p>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
        <button type="button" aria-pressed={appearance.backdrop === "one"} onClick={() => changeLook(freshLook(appearance))} className={`flex cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring ${appearance.backdrop === "one" ? "border-ring bg-muted" : "border-border"}`}>
          <span aria-hidden="true" className="grid size-6 shrink-0 place-items-center rounded-md bg-accent text-accent-foreground"><Dices className="size-4" /></span>
          <span className="text-sm font-medium">One of a kind</span>
        </button>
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
      {([["Style", "composerStyle", COMPOSER_STYLES], ["Size", "composerSize", COMPOSER_SIZES]] as const).map(([title, key, options]) => <div key={key} className="space-y-1.5">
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
    className="flex size-11 cursor-pointer items-center justify-center rounded-pill border border-border transition-transform hover:scale-105 focus-visible:outline-2 focus-visible:outline-ring aria-checked:border-2 aria-checked:border-ring"
    style={{ background: swatch }}
  >
    {selected ? <Check className="size-4 text-white drop-shadow-[0_1px_2px_rgb(0_0_0/0.8)]" aria-hidden="true" /> : null}
  </button>;
}
