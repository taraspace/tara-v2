import type { ReactNode } from "react";
import { ChevronRight } from "lucide-react";

/** A heading of the sidebar that hides what is under it, and then says how much that is. */
export function FoldHeading({ name, folded, count, onToggle, children }: { name: string; folded: boolean; count: number; onToggle: () => void; children?: ReactNode }) {
  return <h2 className="min-w-0 flex-1 text-xs font-medium text-muted-foreground">
    <button type="button" aria-expanded={!folded} onClick={onToggle} className="group/fold flex h-10 w-full items-center gap-1 rounded-lg px-2 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset sm:h-8">
      {name}
      <ChevronRight className={`size-3.5 shrink-0 transition-transform duration-200 ${folded ? "" : "rotate-90"}`} aria-hidden="true" />
      {folded ? <span className="ml-auto font-normal tabular-nums">{children ?? count}</span> : null}
    </button>
  </h2>;
}
