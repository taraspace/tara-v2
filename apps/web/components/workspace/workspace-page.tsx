"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ShoppingBag, Sparkles } from "lucide-react";
import type { ReactNode } from "react";

import { SidebarMark } from "@tara/ui/brand/sidebar-mark";
import { Button } from "@tara/ui/ui/button";
import { useSidebar } from "@tara/ui/ui/sidebar";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { useWorkspaceStore } from "@/stores/workspace-store";

/**
 * Header and scroll body for non-chat pages. The sidebar lives in the shell, not here.
 * `title` is the page's only title (its h1): pages do not repeat it in their body.
 * `fill` gives the body the page's height and no scroll of its own, for a page with columns that each scroll.
 */
export function WorkspacePage({ title, balance, actions, fill, children }: { title: string; balance?: number; actions?: ReactNode; fill?: boolean; children: ReactNode }) {
  const sidebar = useSidebar();
  const guest = useWorkspaceStore((state) => state.viewer.status === "guest");
  const pathname = usePathname();
  const showShop = balance !== undefined && pathname.startsWith("/bag") && pathname !== "/bag/store";
  return <div className="relative flex h-full min-h-0 flex-col">
    <header className="flex h-14 shrink-0 items-center px-3 sm:px-5">
      <div className="flex min-w-0 items-center gap-2">
        {guest ? null : <Button type="button" variant="ghost" size="icon-sm" className={`group/mark h-10 w-auto min-w-10 rounded-lg px-2 sm:h-8 sm:min-w-8 ${sidebar.open ? "md:hidden" : ""}`} aria-label="Open sidebar" title="Open sidebar" onClick={sidebar.toggleSidebar}>
          <SidebarMark />
        </Button>}
        <h1 className="truncate text-sm font-medium">{title}</h1>
      </div>
      <div className="ml-auto flex items-center gap-2">{actions}
      {balance === undefined ? null : <Link href="/bag/points" className="inline-flex h-8 items-center gap-1.5 rounded-pill border border-border px-3 text-sm font-medium tabular-nums hover:bg-muted" aria-label={`Tarapoints: ${balance.toLocaleString()}. View activity`}><Sparkles className="size-3.5 text-accent" aria-hidden="true" /><span className="hidden sm:inline">Tarapoints</span>{balance.toLocaleString()}</Link>}
      {showShop ? <Button nativeButton={false} render={<Link href="/bag/store" prefetch={true} />} variant="accent" size="sm" className="h-8 gap-1.5 rounded-pill px-3"><ShoppingBag className="size-3.5" aria-hidden="true" />Shop</Button> : null}</div>
    </header>
    {fill ? <div className="min-h-0 flex-1">{children}</div> : <ScrollArea className="flex-1">{children}</ScrollArea>}
  </div>;
}

/** In-shell loading state: the header stays, only the body is a placeholder. */
export function WorkspacePageSkeleton({ title, narrow = false }: { title: string; narrow?: boolean }) {
  return <WorkspacePage title={title}>
    <div className={`mx-auto mt-4 w-full space-y-4 px-4 sm:px-6 ${narrow ? "max-w-5xl" : "max-w-4xl"}`} aria-busy="true">
      <div className="h-72 animate-pulse rounded-2xl border border-border bg-card" />
    </div>
  </WorkspacePage>;
}
