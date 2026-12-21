/** How this browser likes Orbit to look. Not part of a session and not sent anywhere. */
import { useSyncExternalStore } from "react";

import { DEFAULT_DOCK, DOCK_MAX, isApp, type AppId } from "@/lib/orbit/apps";
import { parseCredit, type PhotoCredit } from "@/lib/orbit/openverse";

export const WALLPAPERS = [["none", "None"], ["dawn", "Dawn"], ["ocean", "Ocean"], ["forest", "Forest"], ["dusk", "Dusk"]] as const;
export const ICON_STYLES = [["colour", "Colour"], ["accent", "Accent"], ["plain", "Plain"], ["glass", "Glass"], ["neon", "Neon"], ["outline", "Outline"], ["pop", "Pop"], ["sticker", "Sticker"], ["holo", "Holo"]] as const;
export const ICON_SHAPES = [["squircle", "Rounded"], ["circle", "Circle"], ["square", "Square"]] as const;
/** How round the corners of everything inside Orbit are (cards, buttons, inputs, panels). */
export const CORNERS = [["sharp", "Sharp"], ["soft", "Soft"], ["round", "Round"], ["extra", "Extra round"]] as const;
export const SIZES = [["small", "Small"], ["medium", "Medium"], ["large", "Large"]] as const;
type Size = (typeof SIZES)[number][0];
export const ACCENTS = [["tara", "Tara"], ["violet", "Violet"], ["blue", "Blue"], ["green", "Green"], ["pink", "Pink"], ["orange", "Orange"], ["red", "Red"], ["aqua", "Aqua"], ["lime", "Lime"], ["gold", "Gold"], ["magenta", "Magenta"], ["coral", "Coral"]] as const;
export const APP_NAMES = [["shown", "Show"], ["hidden", "Hide"]] as const;
export const SPACINGS = [["tight", "Tight"], ["normal", "Normal"], ["roomy", "Roomy"]] as const;
export const RAIL_SIZES = [["slim", "Slim"], ["normal", "Normal"]] as const;
/** Wide screens: apps down the side as a rail, or across the top as horizontal tabs. */
export const RAIL_LAYOUTS = [["rail", "Vertical"], ["tabs", "Tabs"]] as const;
/** Where the horizontal tabs sit: across the top or along the bottom of Orbit. */
export const TAB_POSITIONS = [["top", "Top"], ["bottom", "Bottom"]] as const;
/** Orbit's home screen: a search bar first, or the For you / Dock layout. */
export const HOME_LAYOUTS = [["search", "Search first"], ["for-you", "For you"]] as const;
export const GLASSES = [["off", "Solid"], ["frosted", "Frosted"], ["clear", "Clear"]] as const;
export const DIMS = [["light", "Light"], ["medium", "Medium"], ["strong", "Strong"]] as const;
/** The veil over a photo wallpaper. */
export const VEILS = { light: "bg-background/40", medium: "bg-background/65", strong: "bg-background/85" } as const;

export type OrbitPrefs = {
  /** "photo" shows the person's own picture. */
  wallpaper: (typeof WALLPAPERS)[number][0] | "photo";
  icons: (typeof ICON_STYLES)[number][0];
  shape: (typeof ICON_SHAPES)[number][0];
  iconSize: Size;
  corners: (typeof CORNERS)[number][0];
  textSize: Size;
  accent: (typeof ACCENTS)[number][0];
  names: (typeof APP_NAMES)[number][0];
  spacing: (typeof SPACINGS)[number][0];
  rail: (typeof RAIL_SIZES)[number][0];
  railLayout: (typeof RAIL_LAYOUTS)[number][0];
  tabPosition: (typeof TAB_POSITIONS)[number][0];
  homeLayout: (typeof HOME_LAYOUTS)[number][0];
  dim: (typeof DIMS)[number][0];
  /** How see-through the home tiles and bars are over a wallpaper. */
  glass: (typeof GLASSES)[number][0];
  /** A data address, or null when none was chosen. */
  photo: string | null;
  /** Who made it, when it came from online. */
  credit: PhotoCredit | null;
  /** The apps kept in the Dock, in order. */
  dock: AppId[];
};

export const DEFAULT_PREFS: OrbitPrefs = { wallpaper: "none", icons: "colour", shape: "squircle", corners: "soft", iconSize: "medium", textSize: "medium", accent: "tara", names: "shown", spacing: "normal", rail: "normal", railLayout: "tabs", tabPosition: "bottom", homeLayout: "search", dim: "medium", glass: "frosted", photo: null, credit: null, dock: [...DEFAULT_DOCK] };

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
  // Only a picture made here: never an address that would be fetched from somewhere else.
  const photo = typeof saved.photo === "string" && saved.photo.startsWith("data:image/") ? saved.photo : null;
  return {
    wallpaper: saved.wallpaper === "photo" && photo ? "photo" : oneOf(WALLPAPERS, saved.wallpaper, DEFAULT_PREFS.wallpaper),
    icons: oneOf(ICON_STYLES, saved.icons, DEFAULT_PREFS.icons),
    shape: oneOf(ICON_SHAPES, saved.shape, DEFAULT_PREFS.shape),
    corners: oneOf(CORNERS, saved.corners, DEFAULT_PREFS.corners),
    iconSize: oneOf(SIZES, saved.iconSize, DEFAULT_PREFS.iconSize),
    textSize: oneOf(SIZES, saved.textSize, DEFAULT_PREFS.textSize),
    accent: oneOf(ACCENTS, saved.accent, DEFAULT_PREFS.accent),
    names: oneOf(APP_NAMES, saved.names, DEFAULT_PREFS.names),
    spacing: oneOf(SPACINGS, saved.spacing, DEFAULT_PREFS.spacing),
    rail: oneOf(RAIL_SIZES, saved.rail, DEFAULT_PREFS.rail),
    railLayout: oneOf(RAIL_LAYOUTS, saved.railLayout, DEFAULT_PREFS.railLayout),
    tabPosition: oneOf(TAB_POSITIONS, saved.tabPosition, DEFAULT_PREFS.tabPosition),
    homeLayout: oneOf(HOME_LAYOUTS, saved.homeLayout, DEFAULT_PREFS.homeLayout),
    dim: oneOf(DIMS, saved.dim, DEFAULT_PREFS.dim),
    glass: oneOf(GLASSES, saved.glass, DEFAULT_PREFS.glass),
    photo,
    credit: photo ? parseCredit(saved.credit) : null,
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
