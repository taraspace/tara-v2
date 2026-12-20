import Link from "next/link";
import { TaraLogo } from "@tara/ui/brand/tara-logo";

const links = [
  { href: "/our-mission", label: "Our mission" },
  { href: "/languages", label: "Languages" },
  { href: "/privacy", label: "Privacy" },
  { href: "/usage-policy", label: "Usage policy" },
];

export function MarketingFooter() {
  return <footer className="border-t border-border">
    <div className="mx-auto flex max-w-[1200px] flex-col gap-8 px-5 py-10 sm:px-8 md:flex-row md:items-end md:justify-between lg:px-10">
      <div><Link href="/" aria-label="TaraSpace home"><TaraLogo /></Link><p className="mt-4 max-w-xs text-sm leading-6 text-muted-foreground">A place to study, think, and get work done.</p><p className="mt-6 text-xs text-muted-foreground">&copy; {new Date().getFullYear()} TaraSpace</p></div>
      <nav className="flex flex-wrap gap-x-6 gap-y-3 text-sm" aria-label="Footer navigation">{links.map(link => <Link key={link.href} href={link.href} className="inline-flex min-h-10 items-center text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring">{link.label}</Link>)}</nav>
    </div>
  </footer>;
}
