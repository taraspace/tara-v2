"use client";

import Link from "next/link";
import { useState } from "react";
import { Menu } from "lucide-react";
import { TaraLogo } from "@tara/ui/brand/tara-logo";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@tara/ui/ui/button";
import { Sheet, SheetContent, SheetTitle } from "@tara/ui/ui/sheet";

// Shown on phones (the header row has no room for them) and listed in the footer too.
const menuLinks = [
  { href: "/our-mission", label: "Our mission" },
  { href: "/review", label: "Reviews" },
  { href: "/docs", label: "Documentation" },
  { href: "/languages", label: "Languages" },
  { href: "/contact", label: "Contact" },
  { href: "/privacy", label: "Privacy" },
  { href: "/usage-policy", label: "Usage policy" },
];

/** `over`: laid over a page's own picture, which has its own light, so it has no ground and no theme button. */
export function MarketingNav({ over = false }: { over?: boolean }) {
  const [menuOpen, setMenuOpen] = useState(false);

  return <header className={over ? "absolute inset-x-0 top-0 z-20" : "border-b border-border bg-background"}>
    <div className="mx-auto flex h-16 max-w-[1200px] items-center justify-between gap-2 px-4 sm:px-8 lg:px-10">
      <Link href="/" aria-label="TaraSpace home" className="inline-flex h-10 items-center"><TaraLogo /></Link>
      <div className="flex items-center gap-2">
        <Link href="/our-mission" className="hidden items-center px-2 text-sm text-muted-foreground hover:text-foreground sm:inline-flex">Our mission</Link>
        <Link href="/docs" className="hidden items-center px-2 text-sm text-muted-foreground hover:text-foreground md:inline-flex">Documentation</Link>
        <Link href="/contact" className="hidden items-center px-2 text-sm text-muted-foreground hover:text-foreground sm:inline-flex">Contact</Link>
        {over ? null : <ThemeToggle />}
        <Button nativeButton={false} render={<Link href="/chat" />} variant="accent">Open<span className="hidden min-[400px]:inline"> workspace</span></Button>
        <Button
          aria-label="Open menu"
          aria-expanded={menuOpen}
          aria-haspopup="dialog"
          className="border-border bg-card text-foreground hover:bg-muted sm:hidden"
          onClick={() => setMenuOpen(true)}
          size="icon"
          type="button"
          variant="outline"
        >
          <Menu className="size-4" />
        </Button>
      </div>
    </div>
    <Sheet open={menuOpen} onOpenChange={setMenuOpen}>
      <SheetContent side="right" className="gap-0 px-5 pb-10 pt-14">
        <SheetTitle className="sr-only">Menu</SheetTitle>
        <nav aria-label="Site navigation" className="flex flex-col">
          {menuLinks.map(link => <Link
            key={link.href}
            href={link.href}
            onClick={() => setMenuOpen(false)}
            className="inline-flex min-h-10 items-center rounded-md px-3 text-base text-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
          >
            {link.label}
          </Link>)}
        </nav>
      </SheetContent>
    </Sheet>
  </header>;
}
