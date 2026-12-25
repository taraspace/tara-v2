import { authorization, failure } from "@/lib/core";

export const SHAPES = ["1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3"] as const;
export type Shape = (typeof SHAPES)[number];
export type Made = { model: string; format: string; picture: string };
export const TOOLS = ["prompt", "inpaint", "erase", "replace", "recolor", "sketch", "outpaint", "background", "upscale"] as const;
export type Tool = (typeof TOOLS)[number];
/** What a tool is told besides the picture (`mask` is a PNG, base64, white where it may change the picture). */
export type EditInput = { prompt?: string; find?: string; mask?: string; left?: number; right?: number; up?: number; down?: number };
/** Exact steps done by the core's picture tool: no model, no credit. Same shapes as `Step` in `crates/pentool`. */
export type PenStep =
  | { op: "crop"; x: number; y: number; width: number; height: number }
  | { op: "rotate"; degrees: number }
  | { op: "flip"; direction: "horizontal" | "vertical" }
  | { op: "resize"; width?: number; height?: number }
  | { op: "auto" | "grayscale" | "sepia" | "invert" }
  | { op: "brightness"; brightness?: number; contrast?: number }
  | { op: "exposure"; stops: number }
  | { op: "tone"; highlights?: number; shadows?: number; whites?: number; blacks?: number }
  | { op: "curves"; points: [number, number][]; channel?: "all" | "red" | "green" | "blue" }
  | { op: "levels"; black?: number; white?: number; gamma?: number }
  | { op: "temperature"; temperature?: number; tint?: number }
  | { op: "hue"; hue?: number; saturation?: number }
  | { op: "vibrance"; vibrance: number }
  | { op: "color"; range: Range; hue?: number; saturation?: number; lightness?: number }
  | { op: "blur"; radius: number }
  | { op: "sharpen"; radius: number; amount: number }
  | { op: "vignette"; amount: number }
  | { op: "round"; radius: number }
  | { op: "opacity"; opacity: number }
  | { op: "text"; content: string; x: number; y: number; size: number; color: string }
  | { op: "denoise"; radius?: number; strength?: number }
  | { op: "despeckle"; threshold?: number }
  | { op: "clarity"; radius?: number; amount: number }
  | { op: "tint"; color: string; amount?: number }
  | { op: "clear"; x: number; y: number; tolerance?: number }
  | { op: "descratch"; threshold?: number; radius?: number; strength?: number }
  | {
      op: "stroke";
      tool: "clone" | "heal" | "patch" | "inpaint" | "smudge" | "dodge" | "burn" | "blur" | "sharpen" | "saturate" | "desaturate" | "paint";
      points: [number, number][];
      radius?: number;
      feather?: number;
      opacity?: number;
      strength?: number;
      source?: { dx?: number; dy?: number };
      color?: string;
    };
export const RANGES = ["red", "orange", "yellow", "green", "cyan", "blue", "purple", "magenta"] as const;
export type Range = (typeof RANGES)[number];
export type Kept = { saved: string; space: string; spaceSlug: string; size: number };

/** Images are core routes (`services/core/src/image_routes.rs`): make a picture to look at, then keep the one accepted. */
export const imagesClient = {
  /** Spends the member's credit; keeps nothing. */
  make: async (prompt: string, aspectRatio: Shape): Promise<Made> => {
    const response = await fetch("/v1/images/make", {
      method: "POST",
      headers: { ...(await authorization()), "content-type": "application/json" },
      body: JSON.stringify({ prompt, aspectRatio }),
    });
    if (!response.ok) throw await failure(response);
    return response.json();
  },
  /** Changes a picture the person has, with one tool, on their credit; keeps nothing for them. */
  edit: async (tool: Tool, image: string, input: EditInput): Promise<Made> => {
    const response = await fetch("/v1/images/edit", {
      method: "POST",
      headers: { ...(await authorization()), "content-type": "application/json" },
      body: JSON.stringify({ tool, image, ...input }),
    });
    if (!response.ok) throw await failure(response);
    return response.json();
  },
  /** Fixed edits, free and the same every time; the picture is not kept unless the person saves it. */
  pen: async (image: string, steps: PenStep[]): Promise<Made> => {
    const response = await fetch("/v1/images/pen", {
      method: "POST",
      headers: { ...(await authorization()), "content-type": "application/json" },
      body: JSON.stringify({ image, steps }),
    });
    if (!response.ok) throw await failure(response);
    return response.json();
  },
  /** The file behind a picture in a design (`space/name`), whole. */
  file: async (picture: string): Promise<Blob> => {
    const response = await fetch(`/v1/images/file?picture=${encodeURIComponent(picture)}`, { headers: await authorization() });
    if (!response.ok) throw await failure(response);
    return response.blob();
  },
  /** `once` makes a second press keep one file. */
  keep: async (picture: Blob, name: string, once: string): Promise<Kept> => {
    const response = await fetch(`/v1/images/keep?name=${encodeURIComponent(name)}&once=${encodeURIComponent(once)}`, {
      method: "POST",
      headers: { ...(await authorization()), "content-type": picture.type || "application/octet-stream" },
      body: picture,
    });
    if (!response.ok) throw await failure(response);
    return response.json();
  },
};
