import autumnFloor from "./autumn-floor.webp";
import autumnFloorSmall from "./autumn-floor-small.webp";
import autumnStump from "./autumn-stump.webp";
import autumnStumpSmall from "./autumn-stump-small.webp";
import autumnUp from "./autumn-up.webp";
import autumnUpSmall from "./autumn-up-small.webp";
import autumnWide from "./autumn-wide.webp";
import autumnWideSmall from "./autumn-wide-small.webp";
import morningFloor from "./morning-floor.webp";
import morningFloorSmall from "./morning-floor-small.webp";
import morningStump from "./morning-stump.webp";
import morningStumpSmall from "./morning-stump-small.webp";
import morningUp from "./morning-up.webp";
import morningUpSmall from "./morning-up-small.webp";
import morningWide from "./morning-wide.webp";
import morningWideSmall from "./morning-wide-small.webp";
import nightFloor from "./night-floor.webp";
import nightFloorSmall from "./night-floor-small.webp";
import nightStump from "./night-stump.webp";
import nightStumpSmall from "./night-stump-small.webp";
import nightUp from "./night-up.webp";
import nightUpSmall from "./night-up-small.webp";
import nightWide from "./night-wide.webp";
import nightWideSmall from "./night-wide-small.webp";
import rainFloor from "./rain-floor.webp";
import rainFloorSmall from "./rain-floor-small.webp";
import rainStump from "./rain-stump.webp";
import rainStumpSmall from "./rain-stump-small.webp";
import rainUp from "./rain-up.webp";
import rainUpSmall from "./rain-up-small.webp";
import rainWide from "./rain-wide.webp";
import rainWideSmall from "./rain-wide-small.webp";

/** One forest, ray traced in Blender (`scene.py` in this folder makes every picture), seen from four places in four lights. */
export const LIGHTS = [
  { id: "morning", name: "Morning" },
  { id: "autumn", name: "Autumn" },
  { id: "rain", name: "After rain" },
  { id: "night", name: "Fireflies" },
] as const;
export type Light = (typeof LIGHTS)[number]["id"];
export type Place = "wide" | "floor" | "up" | "stump";

const picture = (full: { src: string; width: number }, small: { src: string; width: number }) => ({ src: full.src, small: small.src, srcSet: `${small.src} ${small.width}w, ${full.src} ${full.width}w` });

export const PICTURES: Record<Light, Record<Place, ReturnType<typeof picture>>> = {
  morning: { wide: picture(morningWide, morningWideSmall), floor: picture(morningFloor, morningFloorSmall), up: picture(morningUp, morningUpSmall), stump: picture(morningStump, morningStumpSmall) },
  autumn: { wide: picture(autumnWide, autumnWideSmall), floor: picture(autumnFloor, autumnFloorSmall), up: picture(autumnUp, autumnUpSmall), stump: picture(autumnStump, autumnStumpSmall) },
  rain: { wide: picture(rainWide, rainWideSmall), floor: picture(rainFloor, rainFloorSmall), up: picture(rainUp, rainUpSmall), stump: picture(rainStump, rainStumpSmall) },
  night: { wide: picture(nightWide, nightWideSmall), floor: picture(nightFloor, nightFloorSmall), up: picture(nightUp, nightUpSmall), stump: picture(nightStump, nightStumpSmall) },
};
