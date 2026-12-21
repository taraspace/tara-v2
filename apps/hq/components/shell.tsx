"use client";

import { Activity, BarChart3, Boxes, Cloud as CloudIcon, CreditCard, Flag, Gift, HandCoins, Megaphone, KeyRound, LayoutDashboard, LogOut, Moon, ScrollText, ShieldCheck, Sun, Users, Video } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import type { ReactNode } from "react";

import { Loading } from "@/components/loading";
import { MeContext } from "@/components/me";
import { Button } from "@/components/ui";
import type { Me, Permission } from "@/lib/api";
import { signOut } from "@/lib/auth";
import { useLoad } from "@/lib/use-load";
import { cn } from "@/lib/utils";

const pages: { href: string; label: string; icon: typeof Users; needs?: Permission[] }[] = [
  { href: "/", label: "Overview", icon: LayoutDashboard },
  { href: "/accounts", label: "Accounts", icon: Users, needs: ["accounts.see"] },
  { href: "/usage", label: "Usage", icon: BarChart3, needs: ["traffic.see"] },
  { href: "/traffic", label: "Traffic", icon: Activity, needs: ["traffic.see"] },
  { href: "/models", label: "Models", icon: Boxes, needs: ["traffic.see"] },
  { href: "/cloud", label: "Cloud", icon: CloudIcon, needs: ["traffic.see"] },
  { href: "/gather", label: "Gather", icon: Video, needs: ["traffic.see"] },
  { href: "/announcements", label: "Announcements", icon: Megaphone, needs: ["announce"] },
  { href: "/promotions", label: "Promotions", icon: Gift, needs: ["promotions.manage"] },
  { href: "/polar", label: "Polar", icon: CreditCard, needs: ["audit.money"] },
  { href: "/ads", label: "Tara Ads", icon: Megaphone, needs: ["ads.manage"] },
  { href: "/distributors", label: "Distributors", icon: HandCoins, needs: ["distributors.manage"] },
  { href: "/moderation", label: "Moderation", icon: Flag, needs: ["content.moderate"] },
  { href: "/log", label: "Log", icon: ScrollText, needs: ["audit.money", "audit.all"] },
  { href: "/staff", label: "Staff", icon: ShieldCheck, needs: ["staff.manage"] },
  { href: "/passkeys", label: "Your passkeys", icon: KeyRound },
];

export function Shell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const router = useRouter();
  const { resolvedTheme, setTheme } = useTheme();
  const { data: me, error, reload } = useLoad<Me>("/me");
  const leave = () => void signOut().then(() => router.push("/sign-in"));

  if (!me) {
    return (
      <main className="grid min-h-dvh place-content-center gap-2">
        <Loading error={error} retry={reload} />
        {error && (
          <Button variant="ghost" size="sm" onClick={leave}>
            Sign out
          </Button>
        )}
      </main>
    );
  }

  const open = pages.filter((page) => !page.needs || me.owner || page.needs.some((permission) => me.permissions.includes(permission)));
  const current = (href: string) => (href === "/" ? path === "/" : path === href || path.startsWith(`${href}/`));
  const title = open.find((page) => current(page.href))?.label ?? "HQ";

  return (
    <MeContext.Provider value={me}>
      <div className="min-h-dvh lg:flex">
        <aside className="flex flex-col border-b bg-background lg:fixed lg:inset-y-0 lg:w-52 lg:border-r lg:border-b-0">
          <div className="flex h-14 items-center gap-2 px-4">
            <span aria-hidden className="size-6 bg-foreground [mask:url(/tara-mark.svg)_center/contain_no-repeat]" />
            <span className="text-[15px] font-medium">Tara</span>
            <span className="font-mono text-xs text-muted-foreground">hq</span>
          </div>
          <nav aria-label="HQ" className="flex gap-1 overflow-x-auto px-2 pb-2 lg:grid">
            {open.map(({ href, label, icon: Icon }) => (
              <Link
                key={href}
                href={href}
                aria-current={current(href) ? "page" : undefined}
                className={cn("flex h-8 shrink-0 items-center gap-2.5 rounded-md px-2.5 text-[13px] hover:bg-secondary", current(href) && "bg-secondary font-medium")}
              >
                <Icon className={cn("size-4", current(href) ? "text-accent" : "text-muted-foreground")} aria-hidden />
                {label}
              </Link>
            ))}
          </nav>
          <div className="flex items-center gap-1 border-t p-2 lg:mt-auto">
            <div className="min-w-0 flex-1 px-2">
              <p className="truncate text-xs font-medium">{me.email}</p>
              <p className="truncate text-[11px] text-muted-foreground">{me.title || "No role yet"}</p>
            </div>
            <Button variant="ghost" size="icon" aria-label="Change theme" onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}>
              <Sun className="hidden size-4 dark:block" />
              <Moon className="size-4 dark:hidden" />
            </Button>
            <Button variant="ghost" size="icon" aria-label="Sign out" onClick={leave}>
              <LogOut className="size-4" />
            </Button>
          </div>
        </aside>
        <div className="min-w-0 flex-1 lg:ml-52">
          <main className="mx-auto max-w-7xl space-y-5 px-5 py-6 sm:px-8 sm:py-7">
            <h1 className="sr-only">{title}</h1>
            {children}
          </main>
        </div>
      </div>
    </MeContext.Provider>
  );
}
