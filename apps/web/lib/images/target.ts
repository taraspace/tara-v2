import type { Tool } from "@/lib/images/client";
import type { Shape } from "@/lib/images/design";
import type { Box } from "@/lib/images/editor";

/** What an AI tool (or Tara's steps) changes. Everything else in the editor stays as it is. */
export type Target =
  /** A picture layer of the editor. */
  | { kind: "pic"; id: string }
  /** A picture inside the live design, by its shape's id. */
  | { kind: "photo"; id: string }
  /** The picture under the layers. */
  | { kind: "base" }
  /** All of it, painted into one picture. */
  | { kind: "flat" }
  /** Several pictures and none chosen: the person says which. */
  | { kind: "choose"; count: number };

type Layer = { id: string; visible: boolean; text?: unknown };

/**
 * Which picture a tool works on: the chosen one, else the picture under the layers, else (when that is only a design's
 * plain background) the one picture there is.
 */
export function targetOf({ tool, everything, picId, selId, pics, shapes, plain }: {
  tool?: Tool; everything?: boolean; picId: string | null; selId: string | null; pics: readonly Layer[]; shapes: readonly Shape[]; plain: boolean;
}): Target {
  const layers = pics.length > 0 || shapes.length > 0;
  // A sketch is the drawing itself, which is in the layers.
  if (everything || tool === "sketch") return layers ? { kind: "flat" } : { kind: "base" };
  const pictures: Target[] = [
    ...pics.filter((pic) => pic.visible && !pic.text).map((pic) => ({ kind: "pic" as const, id: pic.id })),
    ...shapes.filter((shape) => shape.photo).map((shape) => ({ kind: "photo" as const, id: shape.id })),
  ];
  const chosen = pictures.find((one) => (one.kind === "pic" && one.id === picId) || (one.kind === "photo" && one.id === selId));
  if (chosen) return chosen;
  if (plain) {
    if (pictures.length === 1) return pictures[0]!;
    if (pictures.length > 1) return { kind: "choose", count: pictures.length };
    return layers ? { kind: "flat" } : { kind: "base" };
  }
  // A larger picture has no place for the layers of the small one.
  return tool === "upscale" && layers ? { kind: "flat" } : { kind: "base" };
}

/** Where all of a picture lies when it is shown in `box`: past the edges for `cover`, inside them for `contain`. */
export function placedIn(box: Box, picture: { width: number; height: number }, fit: "cover" | "contain" | "fill"): Box {
  if (fit === "fill") return { x: box.x, y: box.y, width: box.width, height: box.height };
  const by = [box.width / picture.width, box.height / picture.height] as const;
  const scale = fit === "cover" ? Math.max(...by) : Math.min(...by);
  const width = picture.width * scale, height = picture.height * scale;
  return { x: box.x + (box.width - width) / 2, y: box.y + (box.height - height) / 2, width, height };
}

/** The box of the picture inside a shape (a group may hold more than the picture). */
export function photoBox(shape: Shape): Box | null {
  if (!shape.photo) return null;
  const [x, y, width, height] = shape.photo.box;
  return { x: shape.x + x * shape.width, y: shape.y + y * shape.height, width: width * shape.width, height: height * shape.height };
}

/** What Tara asked the editor to run (`ai:` from `edit_image`), or null when it is not one this version knows. */
export type AiAsk = { tool: Tool; prompt?: string; find?: string; area?: Box; left?: number; right?: number; up?: number; down?: number };
export function readAsk(text: string, tools: readonly Tool[]): AiAsk | null {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return null; }
  if (!raw || typeof raw !== "object") return null;
  const from = raw as Record<string, unknown>;
  const tool = tools.find((one) => one === from.tool);
  if (!tool) return null;
  const words = (key: string) => (typeof from[key] === "string" && from[key] ? { [key]: from[key] } : {});
  const side = (key: string) => (Number.isInteger(from[key]) && (from[key] as number) > 0 ? { [key]: from[key] } : {});
  const area = from.area as Box | null | undefined;
  const boxed = area && [area.x, area.y, area.width, area.height].every((part) => typeof part === "number" && Number.isFinite(part)) ? { area: { x: area.x, y: area.y, width: area.width, height: area.height } } : {};
  return { tool, ...words("prompt"), ...words("find"), ...side("left"), ...side("right"), ...side("up"), ...side("down"), ...boxed };
}
