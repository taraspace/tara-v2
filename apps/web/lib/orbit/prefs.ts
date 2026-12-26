/**
 * How this browser likes apps laid out. Not part of a session and not sent anywhere. No colours, backdrop or corners:
 * those are one choice for all of Tara (`lib/appearance.ts`), so Orbit never looks like another product.
 */
import { useSyncExternalStore } from "react";

import { DEFAULT_DOCK, DOCK_MAX, isApp, type AppId } from "@/lib/orbit/apps";

export const ICON_STYLES = [["colour", "Colour"], ["accent", "Accent"], ["plain", "Plain"], ["glass", "Glass"], ["neon", "Neon"], ["outline", "Outline"], ["pop", "Pop"], ["sticker", "Sticker"], ["holo", "Holo"]] as const;
export const ICON_SHAPES = [["squircle", "Rounded"], ["circle", "Circle"], ["square", "Square"]] as const;
export const SIZES = [["small", "Small"], ["medium", "Medium"], ["large", "Large"]] as const;
type Size = (typeof SIZES)[number][0];
export const APP_NAMES = [["shown", "Show"], ["hidden", "Hide"]] as const;
export const SPACINGS = [["tight", "Tight"], ["normal", "Normal"], ["roomy", "Roomy"]] as const;
export const RAIL_SIZES = [["slim", "Slim"], ["normal", "Normal"]] as const;
/** Wide screens: apps down the side as a rail, or across the top as horizontal tabs. */
export const RAIL_LAYOUTS = [["rail", "Vertical"], ["tabs", "Tabs"]] as const;
/** Where the horizontal tabs sit: across the top or along the bottom of Orbit. */
export const TAB_POSITIONS = [["top", "Top"], ["bottom", "Bottom"]] as const;
/** Orbit's home screen: a search bar first, or the For you / Dock layout. */
export const HOME_LAYOUTS = [["search", "Search first"], ["for-you", "For you"]] as const;

export type OrbitPrefs = {
  icons: (typeof ICON_STYLES)[number][0];
  shape: (typeof ICON_SHAPES)[number][0];
  iconSize: Size;
  textSize: Size;
  names: (typeof APP_NAMES)[number][0];
  spacing: (typeof SPACINGS)[number][0];
  rail: (typeof RAIL_SIZES)[number][0];
  railLayout: (typeof RAIL_LAYOUTS)[number][0];
  tabPosition: (typeof TAB_POSITIONS)[number][0];
  homeLayout: (typeof HOME_LAYOUTS)[number][0];
  /** The apps kept in the Dock, in order. */
  dock: AppId[];
};

export const DEFAULT_PREFS: OrbitPrefs = { icons: "plain", shape: "squircle", iconSize: "medium", textSize: "medium", names: "shown", spacing: "normal", rail: "normal", railLayout: "tabs", tabPosition: "bottom", homeLayout: "search", dock: [...DEFAULT_DOCK] };

const KEY = "tara:v2:orbit-prefs";

const oneOf = <T extends string>(options: readonly (readonly [T, string])[], value: unknown, otherwise: T) =>
  options.find(([id]) => id === value)?.[0] ?? otherwise;

/** Reads what was saved. It may come from another version, so anything unknown becomes the default. */
export function parsePrefs(text: string | null): OrbitPrefs {
  let saved: Record<string, unknown> = {};
  try {
    const value: unknown = JSON.parse(text ?? "{}");
    if (value && typeof value === "object") saved = value as Record<string, unknown>;
  } catch { /* not ours: start over */ }
  return {
    icons: oneOf(ICON_STYLES, saved.icons, DEFAULT_PREFS.icons),
    shape: oneOf(ICON_SHAPES, saved.shape, DEFAULT_PREFS.shape),
    iconSize: oneOf(SIZES, saved.iconSize, DEFAULT_PREFS.iconSize),
    textSize: oneOf(SIZES, saved.textSize, DEFAULT_PREFS.textSize),
    names: oneOf(APP_NAMES, saved.names, DEFAULT_PREFS.names),
    spacing: oneOf(SPACINGS, saved.spacing, DEFAULT_PREFS.spacing),
    rail: oneOf(RAIL_SIZES, saved.rail, DEFAULT_PREFS.rail),
    railLayout: oneOf(RAIL_LAYOUTS, saved.railLayout, DEFAULT_PREFS.railLayout),
    tabPosition: oneOf(TAB_POSITIONS, saved.tabPosition, DEFAULT_PREFS.tabPosition),
    homeLayout: oneOf(HOME_LAYOUTS, saved.homeLayout, DEFAULT_PREFS.homeLayout),
    // An empty Dock is a choice; a missing or broken one is not.
    dock: Array.isArray(saved.dock) ? [...new Set(saved.dock.filter(isApp))].slice(0, DOCK_MAX) : [...DEFAULT_DOCK],
  };
}

let current: OrbitPrefs | null = null;
const listeners = new Set<() => void>();

function read() {
  if (!current) {
    try {
      current = parsePrefs(localStorage.getItem(KEY));
    } catch {
      current = DEFAULT_PREFS;
    }
  }
  return current;
}

function subscribe(listen: () => void) {
  listeners.add(listen);
  return () => void listeners.delete(listen);
}

/** False when the browser would not keep it; it still applies for this visit. */
export function setOrbitPrefs(next: OrbitPrefs) {
  current = next;
  listeners.forEach((listen) => listen());
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
    return true;
  } catch {
    return false;
  }
}

export const useOrbitPrefs = () => useSyncExternalStore(subscribe, read, () => DEFAULT_PREFS);
