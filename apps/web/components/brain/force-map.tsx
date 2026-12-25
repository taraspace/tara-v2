"use client";

import { useEffect, useRef } from "react";
import { drag } from "d3-drag";
import { forceCenter, forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY, type SimulationNodeDatum } from "d3-force";
import { select } from "d3-selection";
import { zoom, zoomTransform, type ZoomTransform } from "d3-zoom";

export type MapNode = SimulationNodeDatum & {
  id: string;
  kind: "session" | "tool" | "helper" | "person" | "fellow" | "note";
  label: string;
  r: number;
  calls: number;
  /** A CSS colour, or the name of a token (`--…`). */
  color?: string;
  /** Its name shows without pointing at it. */
  named?: boolean;
  /** A ring: work is going on there now. */
  busy?: boolean;
};
export type MapEdge = { source: MapNode | string; target: MapNode | string; n: number; sim?: number; color?: string; length?: number };

/**
 * The Brain's map, for a person's own Brain and a team's: things joined by lines, to drag, zoom and point at. A canvas
 * cannot be reached by keyboard or read aloud, so whoever shows it offers the same things as buttons or a search beside it.
 */
export function ForceMap({ world, query = "", picked, onPick, label }: { world: { nodes: MapNode[]; edges: MapEdge[] }; query?: string; picked: string | null; onPick: (id: string | null) => void; label: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const live = useRef({ query: "", picked: null as string | null, hover: null as string | null });
  const redraw = useRef<() => void>(() => {});
  const places = useRef(new Map<string, { x: number; y: number }>());
  const pick = useRef(onPick);
  // eslint-disable-next-line react-hooks/refs
  live.current.query = query.trim().toLowerCase();
  // eslint-disable-next-line react-hooks/refs
  live.current.picked = picked;
  // eslint-disable-next-line react-hooks/refs
  pick.current = onPick;

  useEffect(() => {
    const element = canvas.current;
    const context = element?.getContext("2d");
    if (!element || !context) return;
    // Copies: the layout writes places into them.
    const nodes = world.nodes.map((node) => ({ ...node }));
    const edges = world.edges.map((edge) => ({ ...edge }));
    // Drawn again with newer data: everything stays where it was, and so does the zoom.
    const before = places.current;
    let fresh = 0;
    for (const node of nodes) {
      const at = before.get(node.id);
      if (at) { node.x = at.x; node.y = at.y; } else fresh += 1;
    }
    let width = 0, height = 0, view: ZoomTransform = zoomTransform(element);
    const colors = () => {
      const style = getComputedStyle(element);
      const get = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback;
      return { get, accent: get("--accent", "#F0A272"), text: get("--foreground", "#ddd"), muted: get("--muted-foreground", "#999"), line: get("--border", "#444") };
    };
    const neighbours = (id: string) => {
      const set = new Set([id]);
      for (const edge of edges) {
        const a = (edge.source as MapNode).id, b = (edge.target as MapNode).id;
        if (a === id) set.add(b);
        if (b === id) set.add(a);
      }
      return set;
    };
    const draw = () => {
      const { get, accent, text, muted, line } = colors();
      const paint = (color?: string) => (color?.startsWith("--") ? get(color, muted) : color);
      const { query: term, picked: choice, hover } = live.current;
      const focus = hover ?? choice;
      const lit = focus ? neighbours(focus) : null;
      const dim = (node: MapNode) => Boolean((term && !node.label.toLowerCase().includes(term)) || (lit && !lit.has(node.id)));
      context.save();
      context.setTransform(1, 0, 0, 1, 0, 0);
      context.clearRect(0, 0, element.width, element.height);
      context.restore();
      context.save();
      context.translate(width / 2 + view.x, height / 2 + view.y);
      context.scale(view.k, view.k);
      for (const edge of edges) {
        const a = edge.source as MapNode, b = edge.target as MapNode;
        context.globalAlpha = dim(a) && dim(b) ? 0.08 : lit ? 0.75 : 0.35;
        context.strokeStyle = focus && (a.id === focus || b.id === focus) ? accent : edge.sim ? accent : paint(edge.color) ?? line;
        context.setLineDash(edge.sim ? [4 / view.k, 3 / view.k] : []);
        context.lineWidth = (edge.sim ? 0.8 + edge.sim * 1.6 : Math.min(3, 0.6 + Math.log2(1 + edge.n) * 0.4)) / view.k;
        context.beginPath(); context.moveTo(a.x ?? 0, a.y ?? 0); context.lineTo(b.x ?? 0, b.y ?? 0); context.stroke();
      }
      for (const node of nodes) {
        const x = node.x ?? 0, y = node.y ?? 0;
        context.globalAlpha = dim(node) ? 0.15 : 1;
        context.fillStyle = paint(node.color) ?? (node.kind === "session" ? accent : muted);
        context.beginPath();
        if (node.kind === "session" || node.kind === "person") context.arc(x, y, node.r, 0, 6.283); else if (node.kind === "fellow") {
          for (let side = 0; side < 6; side += 1) context.lineTo(x + node.r * 1.1 * Math.sin((side * Math.PI) / 3), y - node.r * 1.1 * Math.cos((side * Math.PI) / 3));
          context.closePath();
        } else if (node.kind === "helper") { context.moveTo(x, y - node.r); context.lineTo(x + node.r, y); context.lineTo(x, y + node.r); context.lineTo(x - node.r, y); context.closePath(); } else context.rect(x - node.r, y - node.r, node.r * 2, node.r * 2);
        context.fill();
        if (node.id === focus) { context.strokeStyle = text; context.lineWidth = 1.5 / view.k; context.stroke(); }
        if (node.busy) {
          context.strokeStyle = accent; context.lineWidth = 2 / view.k;
          context.beginPath(); context.arc(x, y, node.r + 4, 0, 6.283); context.stroke();
        }
        if (node.kind === "person" || node.kind === "fellow") {
          context.fillStyle = get("--orbit-glyph", "#fff"); context.font = `600 ${node.r}px system-ui, sans-serif`; context.textAlign = "center"; context.textBaseline = "middle";
          context.fillText(Array.from(node.label)[0]?.toUpperCase() ?? "", x, y); context.textBaseline = "alphabetic";
        }
        if (node.id === focus || (node.named && view.k > 0.6 && !dim(node)) || (view.k > 0.8 && node.kind === "session" && node.r > 9 && !dim(node)) || view.k > 1.6) {
          context.globalAlpha = dim(node) ? 0.2 : 0.95;
          context.fillStyle = text; context.font = `${11 / Math.max(1, view.k * 0.8)}px system-ui, sans-serif`; context.textAlign = "center";
          context.fillText(node.label.length > 30 ? `${node.label.slice(0, 29)}…` : node.label, x, y - node.r - 5);
        }
      }
      context.restore();
    };
    const simulation = forceSimulation<MapNode>(nodes)
      .force("link", forceLink<MapNode, MapEdge>(edges).id((node) => node.id).distance((edge) => (edge.sim ? 95 - 55 * edge.sim : (edge.length ?? 55))).strength((edge) => (edge.sim ? 0.15 + edge.sim * 0.35 : 0.6)))
      .force("charge", forceManyBody<MapNode>().strength(-140).distanceMax(400))
      .force("center", forceCenter(0, 0))
      // Someone with no session yet, and the shared Fellow, is joined to nothing, and would be pushed out of sight.
      .force("x", forceX<MapNode>().strength((node) => (node.kind === "person" || node.kind === "fellow" ? 0.12 : 0)))
      .force("y", forceY<MapNode>().strength((node) => (node.kind === "person" || node.kind === "fellow" ? 0.12 : 0)))
      .force("collide", forceCollide<MapNode>((node) => node.r + (node.named ? 26 : 5)))
      .on("tick", draw)
      .alpha(before.size === 0 ? 1 : fresh ? 0.4 : 0.03);
    const resize = () => {
      const box = element.getBoundingClientRect();
      const ratio = window.devicePixelRatio || 1;
      width = box.width; height = box.height;
      element.width = Math.round(width * ratio); element.height = Math.round(height * ratio);
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      draw();
    };
    /** The node under the pointer, in the map's own coordinates. */
    const world2 = (clientX: number, clientY: number) => {
      const box = element.getBoundingClientRect();
      return [(clientX - box.left - width / 2 - view.x) / view.k, (clientY - box.top - height / 2 - view.y) / view.k] as const;
    };
    const hit = (clientX: number, clientY: number) => {
      const [x, y] = world2(clientX, clientY);
      let best: MapNode | undefined, bestD = Infinity;
      for (const node of nodes) {
        const d = ((node.x ?? 0) - x) ** 2 + ((node.y ?? 0) - y) ** 2;
        if (d < (node.r + 5) ** 2 && d < bestD) { best = node; bestD = d; }
      }
      return best;
    };
    const surface = select(element);
    surface.call(
      drag<HTMLCanvasElement, unknown, MapNode | undefined>()
        .subject((event) => hit(event.sourceEvent.clientX, event.sourceEvent.clientY))
        .on("start", (event) => {
          const node = event.subject;
          if (!node) return;
          if (!event.active) simulation.alphaTarget(0.3).restart();
          node.fx = node.x; node.fy = node.y;
        })
        .on("drag", (event) => {
          const node = event.subject;
          if (!node) return;
          const [x, y] = world2(event.sourceEvent.clientX, event.sourceEvent.clientY);
          node.fx = x; node.fy = y;
        })
        .on("end", (event) => {
          const node = event.subject;
          if (!node) return;
          if (!event.active) simulation.alphaTarget(0);
          node.fx = null; node.fy = null;
        }),
    );
    surface.call(
      zoom<HTMLCanvasElement, unknown>()
        .scaleExtent([0.25, 5])
        .filter((event) => event.type === "wheel" || !hit(event.clientX ?? event.touches?.[0]?.clientX, event.clientY ?? event.touches?.[0]?.clientY))
        .on("zoom", (event) => { view = event.transform; draw(); }),
    ).on("dblclick.zoom", null);
    const move = (event: PointerEvent) => {
      const id = hit(event.clientX, event.clientY)?.id ?? null;
      if (id !== live.current.hover) { live.current.hover = id; element.style.cursor = id ? "grab" : "default"; draw(); }
    };
    const leave = () => { live.current.hover = null; draw(); };
    const click = (event: MouseEvent) => { pick.current(hit(event.clientX, event.clientY)?.id ?? null); };
    const watch = new ResizeObserver(resize);
    watch.observe(element);
    element.addEventListener("pointermove", move);
    element.addEventListener("pointerleave", leave);
    element.addEventListener("click", click);
    redraw.current = draw;
    resize();
    return () => {
      simulation.stop(); watch.disconnect();
      places.current = new Map(nodes.map((node) => [node.id, { x: node.x ?? 0, y: node.y ?? 0 }]));
      surface.on(".drag", null).on(".zoom", null);
      element.removeEventListener("pointermove", move); element.removeEventListener("pointerleave", leave); element.removeEventListener("click", click);
    };
  }, [world]);

  useEffect(() => { redraw.current(); }, [query, picked]);

  return <canvas ref={canvas} role="img" aria-label={label} className="absolute inset-0 block size-full touch-none" />;
}
