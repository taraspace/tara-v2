"use client";

import { useState, type ReactNode } from "react";

import { Button } from "@tara/ui/ui/button";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { ORBIT_APPS, type AppId } from "@/lib/orbit/apps";
import { APP_NAMES, DEFAULT_PREFS, HOME_LAYOUTS, ICON_SHAPES, ICON_STYLES, RAIL_LAYOUTS, RAIL_SIZES, setOrbitPrefs, SIZES, SPACINGS, TAB_POSITIONS, useOrbitPrefs, type OrbitPrefs } from "@/lib/orbit/prefs";

const SHOWN: AppId[] = ["pictures", "paint", "notes", "settings"];

const segment = "relative grid h-8 min-w-9 cursor-pointer place-items-center rounded-md px-2 text-xs text-muted-foreground has-checked:bg-background has-checked:text-foreground has-checked:shadow-sm has-focus-visible:ring-2 has-focus-visible:ring-ring";

/** One line of the card: what it is, and a small switch of its choices. */
function Row<T extends string>({ label, name, options, value, onChoose, show }: { label: string; name: string; options: readonly (readonly [T, string])[]; value: T; onChoose: (next: T) => void; show: (id: T, label: string) => ReactNode }) {
  return <div role="radiogroup" aria-label={label} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
    <span className="text-sm" aria-hidden="true">{label}</span>
    <div className="flex flex-wrap gap-0.5 rounded-lg bg-muted p-0.5">
      {options.map(([id, text]) => <label key={id} className={segment} title={text}>
        <input type="radio" name={name} value={id} checked={value === id} onChange={() => onChoose(id)} aria-label={text} className="sr-only" />
        <span aria-hidden="true">{show(id, text)}</span>
      </label>)}
    </div>
  </div>;
}

/** How apps are laid out: icons, names, text and tabs. Colours, backdrop and corners are Settings, Appearance, the same everywhere. */
export function SettingsApp() {
  const prefs = useOrbitPrefs();
  const [problem, setProblem] = useState<string | null>(null);

  const set = (change: Partial<OrbitPrefs>) => {
    setProblem(setOrbitPrefs({ ...prefs, ...change }) ? null : "Your browser could not keep this, so it lasts only for this visit.");
  };
  return <ScrollArea className="flex-1">
    <div className="mx-auto w-full max-w-md space-y-5 p-4">
      {/* What All apps will look like with these choices. */}
      <div aria-hidden="true" className="rounded-2xl border border-border">
        <div className="flex justify-evenly px-2 py-6">
          {SHOWN.map((app) => {
            const { name, icon: Icon } = ORBIT_APPS[app];
            return <span key={app} className="flex min-w-0 flex-col items-center gap-1.5">
              <span className={`orbit-icon orbit-icon-${app} grid size-12 place-items-center`}><Icon className="size-6" strokeWidth={1.75} /></span>
              {prefs.names === "shown" ? <span className="max-w-full truncate text-xs">{name}</span> : null}
            </span>;
          })}
        </div>
      </div>

      <div className="divide-y divide-border rounded-2xl border border-border bg-card">
        <Row label="Icon style" name="orbit-icons" options={ICON_STYLES} value={prefs.icons} onChoose={(icons) => set({ icons })} show={(id) => <span data-orbit-icons={id} data-orbit-icon-size="medium"><span className="orbit-icon orbit-icon-paint block size-5" /></span>} />
        <Row label="Icon shape" name="orbit-shape" options={ICON_SHAPES} value={prefs.shape} onChoose={(shape) => set({ shape })} show={(id) => <span className={`block size-4 border-2 border-current ${id === "circle" ? "rounded-full" : id === "square" ? "rounded-[2px]" : "rounded-[5px]"}`} />} />
        <Row label="Icon size" name="orbit-icon-size" options={SIZES} value={prefs.iconSize} onChoose={(iconSize) => set({ iconSize })} show={(id) => <span className={`block rounded-[27%] bg-current ${id === "small" ? "size-2.5" : id === "large" ? "size-5" : "size-3.5"}`} />} />
        <Row label="Text size" name="orbit-text-size" options={SIZES} value={prefs.textSize} onChoose={(textSize) => set({ textSize })} show={(id) => <span className={id === "small" ? "text-[11px]" : id === "large" ? "text-[19px]" : "text-[15px]"}>A</span>} />
      </div>

      <div className="divide-y divide-border rounded-2xl border border-border bg-card">
        <Row label="Home layout" name="orbit-home-layout" options={HOME_LAYOUTS} value={prefs.homeLayout} onChoose={(homeLayout) => set({ homeLayout })} show={(_, text) => text} />
        <Row label="App names" name="orbit-names" options={APP_NAMES} value={prefs.names} onChoose={(names) => set({ names })} show={(_, text) => text} />
        <Row label="Spacing" name="orbit-spacing" options={SPACINGS} value={prefs.spacing} onChoose={(spacing) => set({ spacing })} show={(_, text) => text} />
        {/* Only wide screens have a rail or tabs. */}
        <div className="hidden lg:block">
          <Row label="Rail layout" name="orbit-rail-layout" options={RAIL_LAYOUTS} value={prefs.railLayout} onChoose={(railLayout) => set({ railLayout })} show={(_, text) => text} />
          {prefs.railLayout === "rail" ? <Row label="Rail size" name="orbit-rail" options={RAIL_SIZES} value={prefs.rail} onChoose={(rail) => set({ rail })} show={(_, text) => text} /> : null}
          {prefs.railLayout === "tabs" ? <Row label="Tab position" name="orbit-tab-position" options={TAB_POSITIONS} value={prefs.tabPosition} onChoose={(tabPosition) => set({ tabPosition })} show={(_, text) => text} /> : null}
        </div>
      </div>

      <p className="px-1 text-sm text-muted-foreground">Colours, backdrop and corners come from Appearance, in your account settings, so apps always match the rest of Tara.</p>

      {problem ? <p role="status" className="text-sm text-muted-foreground">{problem}</p> : null}
      <div className="text-center">
        <Button type="button" variant="ghost" size="sm" onClick={() => set(DEFAULT_PREFS)}>Reset the look</Button>
      </div>
    </div>
  </ScrollArea>;
}
