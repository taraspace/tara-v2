"use client";

import { useRef, useState, type ReactNode } from "react";
import { Plus } from "lucide-react";

import { OnlineWallpapers } from "@/components/panel/online-wallpapers";
import { CreditLine } from "@/components/panel/photo-credit";
import { Button } from "@tara/ui/ui/button";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { ORBIT_APPS, type AppId } from "@/lib/orbit/apps";
import { ACCENTS, APP_NAMES, CORNERS, DEFAULT_PREFS, DIMS, GLASSES, HOME_LAYOUTS, ICON_SHAPES, ICON_STYLES, RAIL_LAYOUTS, RAIL_SIZES, setOrbitPrefs, SIZES, SPACINGS, TAB_POSITIONS, useOrbitPrefs, VEILS, WALLPAPERS, type OrbitPrefs } from "@/lib/orbit/prefs";
import { PICTURE_TYPES, shrink } from "@/lib/pictures";

const SHOWN: AppId[] = ["pictures", "paint", "notes", "settings"];

const thumb = "relative block h-16 w-12 cursor-pointer rounded-xl border border-border bg-background bg-cover bg-center has-checked:ring-2 has-checked:ring-ring has-checked:ring-offset-2 has-checked:ring-offset-background has-focus-visible:ring-2 has-focus-visible:ring-ring";
const segment = "relative grid h-8 min-w-9 cursor-pointer place-items-center rounded-md px-2 text-xs text-muted-foreground has-checked:bg-background has-checked:text-foreground has-checked:shadow-sm has-focus-visible:ring-2 has-focus-visible:ring-ring";

const photoStyle = (photo: string | null) => (photo ? { backgroundImage: `url("${photo}")` } : undefined);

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

/** Orbit's own settings: how it looks, and nothing outside it. Works signed out. */
export function SettingsApp() {
  const prefs = useOrbitPrefs();
  const chooser = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const set = (change: Partial<OrbitPrefs>) => {
    setProblem(setOrbitPrefs({ ...prefs, ...change }) ? null : "Your browser could not keep this, so it lasts only for this visit.");
  };
  const upload = async (file: File) => {
    try {
      set({ photo: await shrink(file), wallpaper: "photo", credit: null });
    } catch (failure) {
      setProblem(failure instanceof Error ? failure.message : "That picture could not be read.");
    }
  };

  return <ScrollArea className="flex-1">
    <div className="mx-auto w-full max-w-md space-y-5 p-4">
      {/* What All apps will look like with these choices. */}
      <div aria-hidden="true" className={`relative overflow-hidden rounded-2xl border border-border bg-cover bg-center ${prefs.wallpaper === "photo" ? "" : `orbit-wallpaper-${prefs.wallpaper}`}`} style={prefs.wallpaper === "photo" ? photoStyle(prefs.photo) : undefined}>
        {prefs.wallpaper === "photo" ? <div className={`absolute inset-0 ${VEILS[prefs.dim]}`} /> : null}
        <div className="relative flex justify-evenly px-2 py-6">
          {SHOWN.map((app) => {
            const { name, icon: Icon } = ORBIT_APPS[app];
            return <span key={app} className="flex min-w-0 flex-col items-center gap-1.5">
              <span className={`orbit-icon orbit-icon-${app} grid size-12 place-items-center`}><Icon className="size-6" strokeWidth={1.75} /></span>
              {prefs.names === "shown" ? <span className="max-w-full truncate text-xs">{name}</span> : null}
            </span>;
          })}
        </div>
      </div>

      <fieldset>
        <legend className="mb-2 text-sm font-medium">Wallpaper</legend>
        <div className="flex flex-wrap gap-2.5 p-1">
          {WALLPAPERS.map(([id, label]) => <label key={id} title={label} className={`${thumb} orbit-wallpaper-${id}`}>
            <input type="radio" name="orbit-wallpaper" value={id} checked={prefs.wallpaper === id} onChange={() => set({ wallpaper: id })} aria-label={label} className="sr-only" />
          </label>)}
          {prefs.photo ? <label title="Your photo" className={thumb} style={photoStyle(prefs.photo)}>
            <input type="radio" name="orbit-wallpaper" value="photo" checked={prefs.wallpaper === "photo"} onChange={() => set({ wallpaper: "photo" })} aria-label="Your photo" className="sr-only" />
          </label> : null}
          <Button type="button" variant="outline" className="h-16 w-12 rounded-xl border-dashed" aria-label={prefs.photo ? "Change your photo" : "Add your photo"} title={prefs.photo ? "Change your photo" : "Add your photo"} onClick={() => chooser.current?.click()}><Plus aria-hidden="true" /></Button>
        </div>
        {prefs.credit ? <CreditLine credit={prefs.credit} className="px-1" /> : null}
        {prefs.photo ? <Button type="button" variant="link" size="xs" className="px-1" onClick={() => set({ photo: null, wallpaper: "none", credit: null })}>Remove photo</Button> : null}
        <input
          ref={chooser}
          type="file"
          accept={PICTURE_TYPES}
          hidden
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void upload(file);
          }}
        />
      </fieldset>

      {prefs.wallpaper !== "none" ? <div className="rounded-2xl border border-border bg-card">
        <Row label="Transparency" name="orbit-glass" options={GLASSES} value={prefs.glass} onChoose={(glass) => set({ glass })} show={(_, text) => text} />
      </div> : null}

      {prefs.wallpaper === "photo" ? <div className="rounded-2xl border border-border bg-card">
        <Row label="Photo dimming" name="orbit-dim" options={DIMS} value={prefs.dim} onChoose={(dim) => set({ dim })} show={(_, text) => text} />
      </div> : null}

      <OnlineWallpapers onChoose={(photo, credit) => set({ photo, credit, wallpaper: "photo" })} />

      <div className="divide-y divide-border rounded-2xl border border-border bg-card">
        <Row label="Accent colour" name="orbit-accent" options={ACCENTS} value={prefs.accent} onChoose={(accent) => set({ accent })} show={(id) => <span className={`orbit-swatch-${id} block size-4 rounded-full`} />} />
        <Row label="Icon style" name="orbit-icons" options={ICON_STYLES} value={prefs.icons} onChoose={(icons) => set({ icons })} show={(id) => <span data-orbit-icons={id} data-orbit-icon-size="medium"><span className="orbit-icon orbit-icon-paint block size-5" /></span>} />
        <Row label="Icon shape" name="orbit-shape" options={ICON_SHAPES} value={prefs.shape} onChoose={(shape) => set({ shape })} show={(id) => <span className={`block size-4 border-2 border-current ${id === "circle" ? "rounded-full" : id === "square" ? "rounded-[2px]" : "rounded-md"}`} />} />
        <Row label="Corner radius" name="orbit-corners" options={CORNERS} value={prefs.corners} onChoose={(corners) => set({ corners })} show={(id) => <span className={`block size-4 border-2 border-b-0 border-r-0 border-current ${id === "sharp" ? "rounded-tl-none" : id === "soft" ? "rounded-tl-[4px]" : id === "round" ? "rounded-tl-[8px]" : "rounded-tl-[14px]"}`} />} />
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

      {problem ? <p role="status" className="text-sm text-muted-foreground">{problem}</p> : null}
      <div className="text-center">
        <Button type="button" variant="ghost" size="sm" onClick={() => set(DEFAULT_PREFS)}>Reset the look</Button>
      </div>
    </div>
  </ScrollArea>;
}
