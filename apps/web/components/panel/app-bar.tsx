"use client";

import { createContext, Fragment, useContext, useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ChevronLeft, ChevronRight, Ellipsis, type LucideIcon } from "lucide-react";

import { Button } from "@tara/ui/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@tara/ui/ui/dropdown-menu";

export type AppAction = { label: string; icon: LucideIcon; onSelect: () => void; disabled?: boolean; separated?: boolean };

/**
 * Orbit's own actions (close this app, close all, hide Orbit). On a small screen they go at the end of the shown
 * app's ⋯, so the header holds one menu; Orbit draws its own ⋯ only for an app with no `AppBar` (`claim`).
 */
/**
 * `claim(desktop)`: an AppBar in the header; `desktop` is false when the wide-screen row has nothing left to show
 * (tabs layout, an app at its root). `topSlot` is where such an app's own menu goes instead: the top bar.
 */
export const OrbitMenu = createContext<{ items: AppAction[]; claim: (desktop?: boolean) => () => void; tabs: boolean; appName: string | null; topSlot: HTMLElement | null }>({ items: [], claim: () => () => {}, tabs: false, appName: null, topSlot: null });

/** True on wide screens (the `lg` breakpoint), where Orbit has its rail or tabs. */
function useWide() {
  const [wide, setWide] = useState(() => typeof window !== "undefined" && window.matchMedia("(min-width: 1024px)").matches);
  useEffect(() => {
    const media = window.matchMedia("(min-width: 1024px)");
    const update = () => setWide(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  return wide;
}

function MenuItems({ items, className }: { items: AppAction[]; className?: string }) {
  return items.map(({ label, icon: ItemIcon, onSelect, disabled, separated }) => <Fragment key={label}>
    {separated ? <DropdownMenuSeparator className={className} /> : null}
    <DropdownMenuItem className={className} disabled={disabled} onClick={onSelect}><ItemIcon aria-hidden="true" />{label}</DropdownMenuItem>
  </Fragment>);
}

/** A ⋯ menu: the app's actions, then Orbit's on small screens. Hidden on wide screens when only Orbit's are left. */
export function MoreMenu({ menu, orbit }: { menu: AppAction[]; orbit: AppAction[] }) {
  if (!menu.length && !orbit.length) return null;
  return <DropdownMenu>
    <DropdownMenuTrigger render={<Button type="button" variant="ghost" size="icon-xs" className={menu.length ? "" : "lg:hidden"} aria-label="More actions" title="More actions" />}>
      <Ellipsis aria-hidden="true" />
    </DropdownMenuTrigger>
    <DropdownMenuContent>
      <MenuItems items={menu} />
      <MenuItems items={orbit.map((item, at) => ({ ...item, separated: at === 0 && menu.length > 0 }))} className="lg:hidden" />
    </DropdownMenuContent>
  </DropdownMenu>;
}

/** One step of where the person is. Every step but the last can be gone back to. */
export type Crumb = { label: string; onSelect?: () => void };
/** Two to four ways of seeing the same thing. */
export type AppViews<T extends string> = { value: T; options: readonly (readonly [T, string])[]; onChange: (next: T) => void };

/**
 * The shown app's part of Orbit's header. The app says what is there and this draws it, so every app looks alike:
 * the path (`App › Item`, in place of the app's name), its views, what is used too often to hide, then ⋯ for the rest.
 * Where there is little room the path becomes ‹ and the item, and the views take a second row (`globals.css`).
 * `slot` is null while the app is not the one shown. The slot is a size container.
 */
export function AppBar<T extends string>({ slot, crumbs, views, menu, children }: { slot: HTMLElement | null; crumbs?: Crumb[]; views?: AppViews<T>; menu: AppAction[]; children?: ReactNode }) {
  const orbit = useContext(OrbitMenu);
  const { claim, tabs, appName, topSlot } = orbit;
  const wide = useWide();
  // With the horizontal tabs layout the tab already names the app, so the root screen's single crumb (the app's
  // own name) is left out; sub-page paths and any other root label still show.
  const rootOnly = tabs && crumbs?.length === 1 && crumbs[0].label === appName;
  // On small screens there is no tab to read: the header always says which app this is.
  const here = rootOnly && wide ? undefined : crumbs?.at(-1) ?? (!wide && appName ? { label: appName } : undefined);
  const before = rootOnly ? undefined : crumbs?.at(-2);
  // On wide screens with the tabs layout, an app at its root with only a menu has nothing for the header row to
  // show (the name is in the tab): the row collapses rather than staying as a bare strip.
  const desktop = !rootOnly || !!views || !!children;
  useEffect(() => (slot ? claim(desktop) : undefined), [slot, claim, desktop]);
  if (!slot) return null;
  // A root app whose wide-screen header row is hidden keeps its own actions (Reload, Open in new tab, …) in the
  // top bar; on small screens the header row still shows, so the menu stays there.
  const target = !desktop && wide && topSlot ? topSlot : slot;
  return createPortal(<>
    {here ? <nav aria-label="Path" data-orbit-path className="flex h-8 min-w-0 flex-1 items-center gap-1">
      {before?.onSelect ? <Button type="button" variant="ghost" size="icon-xs" className="orbit-crumb-back" aria-label={`Back to ${before.label}`} onClick={before.onSelect}><ChevronLeft aria-hidden="true" /></Button> : null}
      {crumbs?.slice(0, -1).map((crumb) => <span key={crumb.label} className="orbit-crumb-before flex shrink-0 items-center gap-1 text-sm leading-5 text-muted-foreground">
        <button type="button" onClick={crumb.onSelect} className="rounded-md bg-transparent px-1 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">{crumb.label}</button>
        <ChevronRight className="size-3.5" aria-hidden="true" />
      </span>)}
      <h2 aria-current="page" title={here.label} className="flex h-5 min-w-0 items-center truncate text-sm leading-5 font-medium">{here.label}</h2>
    </nav> : null}
    {views ? <div role="group" aria-label="View" className="orbit-views flex items-center gap-0.5">
      {views.options.map(([id, label]) => <Button key={id} type="button" size="xs" variant={views.value === id ? "secondary" : "ghost"} aria-pressed={views.value === id} onClick={() => views.onChange(id)} className="h-8 px-2 text-sm leading-5 font-medium">{label}</Button>)}
    </div> : null}
    <div className="ml-auto flex items-center gap-1">{children}</div>
    <MoreMenu menu={menu} orbit={orbit.items} />
  </>, target);
}
