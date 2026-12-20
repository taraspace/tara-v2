"use client";

import type { ContextEvent, ContextPoint } from "@/lib/chat/context";

const W = 320;

const LAYERS = [
  { key: "instructions", className: "text-teal-500" },
  { key: "chat_summary", className: "text-amber-500" },
  { key: "earlier", className: "text-sky-500" },
  { key: "current", className: "text-indigo-500" },
  { key: "tools", className: "text-orange-500" },
] as const;

const fmt = (n: number) => {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, "")}K`;
  return `${Math.round(n)}`;
};

function niceCeil(value: number) {
  if (!Number.isFinite(value) || value <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(value));
  const fraction = value / power;
  const nice = fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 5 ? 5 : 10;
  return nice * power;
}

/** Stacked context over time: one point per model step, the budget line and the provider-reported prompt tokens. */
export function ContextChart({
  points,
  events,
  height = 120,
  expanded = false,
  hover,
  onHover,
  onClick,
}: {
  points: ContextPoint[];
  events: ContextEvent[];
  height?: number;
  expanded?: boolean;
  hover?: number | null;
  onHover?: (index: number | null) => void;
  onClick?: () => void;
}) {
  const pad = expanded ? { left: 34, right: 8, top: 10, bottom: 18 } : { left: 2, right: 2, top: 6, bottom: 4 };
  const chart = (() => {
    const n = points.length;
    let max = 1;
    for (const point of points) {
      const stack = point.tokens
        ? (point.tokens.instructions ?? 0) + (point.tokens.chat_summary ?? 0) + (point.tokens.earlier ?? 0) + (point.tokens.current ?? 0) + (point.tokens.tools ?? 0)
        : 0;
      max = Math.max(max, point.budget ?? 0, point.prompt_tokens ?? 0, stack);
    }
    const maxY = niceCeil(max * 1.06);
    const xs = points.map((_, index) =>
      n === 1 ? pad.left + (W - pad.left - pad.right) / 2 : pad.left + (index * (W - pad.left - pad.right)) / (n - 1),
    );
    const y = (value: number) => pad.top + (1 - value / maxY) * (height - pad.top - pad.bottom);

    // Stacked areas only where snapshots exist (older chats only have reported prompt tokens). Each layer sits on
    // the cumulative total of the layers before it; tools are stacked on top of the history.
    const snapshots = points.map((point, index) => ({ point, index })).filter(({ point }) => point.tokens);
    const cumulative: number[][] = [];
    for (const [layerIndex, layer] of LAYERS.entries()) {
      cumulative.push(
        snapshots.map(({ point }, position) => (point.tokens?.[layer.key] ?? 0) + (layerIndex > 0 ? cumulative[layerIndex - 1][position] : 0)),
      );
    }
    const areas = LAYERS.map((layer, layerIndex) => {
      const top = cumulative[layerIndex];
      const base = layerIndex > 0 ? cumulative[layerIndex - 1] : snapshots.map(() => 0);
      const forward = snapshots.map(({ index }, position) => `${xs[index].toFixed(1)},${y(top[position]).toFixed(1)}`);
      const backward = snapshots.map(({ index }, position) => `${xs[index].toFixed(1)},${y(base[position]).toFixed(1)}`).reverse();
      const polygon = snapshots.length > 0 ? `M${forward.join(" L")} L${backward.join(" L")} Z` : "";
      return { layer, polygon };
    });

    const line = (values: (number | null | undefined)[]) =>
      points
        .map((_, index) => ({ value: values[index], x: xs[index] }))
        .filter((entry): entry is { value: number; x: number } => typeof entry.value === "number" && entry.value > 0)
        .map(({ value, x }) => `${x.toFixed(1)},${y(value).toFixed(1)}`)
        .join(" ");
    const budgetLine = line(points.map((point) => point.budget));
    const promptLine = line(points.map((point) => point.prompt_tokens));

    const eventMarks = events
      .map((event) => {
        if (event.step_id != null) {
          const index = points.findIndex((point) => point.id === event.step_id);
          if (index >= 0) return { event, x: xs[index] };
        }
        if (event.at) {
          const index = points.findIndex((point) => point.at >= event.at!);
          if (index >= 0) return { event, x: xs[index] };
        }
        return n ? { event, x: xs[n - 1] } : null;
      })
      .filter((mark): mark is { event: ContextEvent; x: number } => mark !== null);

    const turnLabels: { x: number; seq: number }[] = [];
    for (const [index, point] of points.entries()) {
      if (index === 0 || point.seq !== points[index - 1].seq) turnLabels.push({ x: xs[index], seq: point.seq });
    }
    return { xs, y, maxY, areas, budgetLine, promptLine, eventMarks, turnLabels, snapshots: snapshots.length };
  })();

  if (!points.length) {
    return <p className="py-6 text-center text-xs text-muted-foreground">No context recorded yet. Send a message and it will appear here.</p>;
  }

  const move = (event: React.PointerEvent<SVGRectElement>) => {
    if (!onHover) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width === 0) return;
    const x = ((event.clientX - rect.left) / rect.width) * W;
    let best = 0;
    let distance = Infinity;
    for (let index = 0; index < chart.xs.length; index++) {
      const delta = Math.abs(chart.xs[index] - x);
      if (delta < distance) {
        distance = delta;
        best = index;
      }
    }
    onHover(best);
  };

  const svg = <svg viewBox={`0 0 ${W} ${height}`} className="block h-auto w-full overflow-visible" role="img" aria-label="Context size over time">
    {expanded ? <>
      <line x1={pad.left} x2={W - pad.right} y1={chart.y(0)} y2={chart.y(0)} className="stroke-border" strokeWidth="0.6" />
      <text x={pad.left - 4} y={chart.y(chart.maxY) + 3} textAnchor="end" className="fill-muted-foreground" fontSize={7}>{fmt(chart.maxY)}</text>
      <text x={pad.left - 4} y={chart.y(0) + 2} textAnchor="end" className="fill-muted-foreground" fontSize={7}>0</text>
    </> : null}

    {chart.snapshots > 0 ? chart.areas.map(({ layer, polygon }) => polygon
      ? <path key={layer.key} d={polygon} className={layer.className} fill="currentColor" fillOpacity={0.62} stroke="none" />
      : null) : null}

    {chart.budgetLine ? <polyline points={chart.budgetLine} fill="none" className="stroke-foreground/45" strokeWidth="1" strokeDasharray="4 3" /> : null}
    {chart.promptLine ? <polyline points={chart.promptLine} fill="none" className="stroke-foreground/80" strokeWidth="1.4" /> : null}
    {points.map((point, index) => point.prompt_tokens != null
      ? <circle key={index} cx={chart.xs[index]} cy={chart.y(point.prompt_tokens)} r={expanded ? 2 : 1.5} className="fill-foreground" />
      : null)}

    {chart.eventMarks.map(({ event, x }, index) => <g key={event.id ?? `event-${index}`}>
      <line x1={x} x2={x} y1={pad.top} y2={height - pad.bottom} className={event.kind === "chat_digest" ? "stroke-amber-500" : "stroke-violet-500"} strokeWidth="1" strokeDasharray="2 3" opacity="0.75" />
      <circle cx={x} cy={pad.top} r="2" className={event.kind === "chat_digest" ? "fill-amber-500" : "fill-violet-500"} />
    </g>)}

    {expanded && chart.turnLabels.length <= 12 ? chart.turnLabels.map(({ x, seq }) => <text
      key={`turn-${seq}`}
      x={x}
      y={height - 4}
      textAnchor="middle"
      className="fill-muted-foreground"
      fontSize={7}
    >t{seq}</text>) : null}

    {hover != null && chart.xs[hover] != null ? <line x1={chart.xs[hover]} x2={chart.xs[hover]} y1={pad.top} y2={height - pad.bottom} className="stroke-foreground/60" strokeWidth="0.8" /> : null}
    {expanded && onHover ? <rect x="0" y="0" width={W} height={height} fill="transparent" onPointerMove={move} onPointerLeave={() => onHover(null)} /> : null}
  </svg>;

  if (onClick) {
    return <button type="button" onClick={onClick} className="block w-full rounded-md text-left outline-none focus-visible:outline-2 focus-visible:outline-ring" aria-label="Open the context timeline">{svg}</button>;
  }
  return svg;
}
