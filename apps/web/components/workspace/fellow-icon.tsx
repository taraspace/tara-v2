"use client";

import { Bot, CalendarDays, Code2, LineChart, Mail, NotebookPen, Search, Sparkles } from "lucide-react";

/** The icons a fellow may wear. The core stores the id; the screen draws it with an Orbit-style tile. */
export const FELLOW_ICONS = [
  { id: "sparkles", label: "Sparkles", icon: Sparkles, tone: "orbit-icon-artifacts" },
  { id: "bot", label: "Helper", icon: Bot, tone: "orbit-icon-messages" },
  { id: "search", label: "Researcher", icon: Search, tone: "orbit-icon-spaces" },
  { id: "pen", label: "Writer", icon: NotebookPen, tone: "orbit-icon-notes" },
  { id: "chart", label: "Analyst", icon: LineChart, tone: "orbit-icon-markets" },
  { id: "calendar", label: "Planner", icon: CalendarDays, tone: "orbit-icon-calendar" },
  { id: "mail", label: "Inbox", icon: Mail, tone: "orbit-icon-email" },
  { id: "code", label: "Coder", icon: Code2, tone: "orbit-icon-code" },
] as const;

export const DEFAULT_FELLOW_ICON = "sparkles";

export function FellowIcon({ icon, className = "size-9" }: { icon?: string | null; className?: string }) {
  const found = FELLOW_ICONS.find((item) => item.id === icon) ?? FELLOW_ICONS[0];
  const Glyph = found.icon;
  return <span className={`orbit-icon grid shrink-0 place-items-center ${found.tone} ${className}`} aria-hidden="true">
    <Glyph className="size-[55%]" strokeWidth={2} />
  </span>;
}

export function FellowIconPicker({ value, onChange }: { value: string; onChange: (icon: string) => void }) {
  return <div role="radiogroup" aria-label="Fellow icon" className="flex flex-wrap gap-2">
    {FELLOW_ICONS.map((item) => <button
      key={item.id}
      type="button"
      role="radio"
      aria-checked={value === item.id}
      aria-label={item.label}
      title={item.label}
      onClick={() => onChange(item.id)}
      className={`rounded-[30%] p-0.5 outline-none transition-shadow focus-visible:ring-2 focus-visible:ring-ring ${value === item.id ? "ring-2 ring-ring ring-offset-2 ring-offset-background" : "opacity-70 hover:opacity-100"}`}
    >
      <FellowIcon icon={item.id} className="size-9" />
    </button>)}
  </div>;
}
