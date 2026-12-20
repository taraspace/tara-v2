"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Bookmark,
  Clapperboard,
  Home,
  Search,
  Sparkles,
} from "lucide-react";

export function AppNav({
  onNotify,
}: {
  onNotify?: (message: string) => void;
}) {
  const pathname = usePathname();
  const isHome = pathname === "/home";
  const isSearch = pathname === "/search";
  const isReels = pathname === "/" || pathname === "/reels";
  const isProfile = pathname === "/profile";

  const railItemClass = (isActive: boolean) =>
    [
      "relative grid size-10 place-items-center rounded-xl transition",
      "text-white/45 hover:bg-white/6 hover:text-white active:scale-95",
      isActive ? "text-white" : "",
    ]
      .filter(Boolean)
      .join(" ");

  const bottomItemClass = (isActive: boolean) =>
    [
      "grid size-11 place-items-center rounded-full transition",
      "text-white/48 hover:text-white",
      isActive ? "text-white" : "",
    ]
      .filter(Boolean)
      .join(" ");

  return (
    <>
      <aside
        className="fixed inset-y-0 left-0 z-40 hidden w-16 flex-col items-center gap-4 border-r border-white/8 bg-[#0a0a0a] py-4 md:flex"
        aria-label="Primary navigation"
      >
        <Link
          className="grid size-9 place-items-center text-xl font-extrabold tracking-[-0.08em] text-white no-underline"
          href="/home"
          aria-label="swarmgg home"
        >
          s
        </Link>

        <div className="flex flex-col gap-2">
          <Link
            className={railItemClass(isHome)}
            href="/home"
            aria-label="Home"
            aria-current={isHome ? "page" : undefined}
          >
            <Home size={21} />
          </Link>
          <Link
            className={railItemClass(isSearch)}
            href="/search"
            aria-label="Search"
            aria-current={isSearch ? "page" : undefined}
          >
            <Search size={21} />
          </Link>
          <Link
            className={railItemClass(isProfile)}
            href="/profile"
            aria-label="Profile"
            aria-current={isProfile ? "page" : undefined}
          >
            <Sparkles size={21} />
          </Link>
          <Link
            className={railItemClass(isReels)}
            href="/"
            aria-label="Artifact reels"
            aria-current={isReels ? "page" : undefined}
          >
            <Clapperboard size={21} />
          </Link>
        </div>

        <div className="flex-1" />

        <button
          className={railItemClass(false)}
          type="button"
          aria-label="Saved"
          onClick={() => onNotify?.("Saved artifacts are next")}
        >
          <Bookmark size={21} />
        </button>
      </aside>

      <nav
        className="fixed inset-x-0 bottom-0 z-35 flex h-14 items-center justify-around border-t border-white/8 bg-[#0a0a0a] px-2 md:hidden"
        aria-label="Mobile navigation"
      >
        <Link
          className={bottomItemClass(isHome)}
          href="/home"
          aria-label="Home"
          aria-current={isHome ? "page" : undefined}
        >
          <Home size={20} />
        </Link>
        <Link
          className={bottomItemClass(isSearch)}
          href="/search"
          aria-label="Search"
          aria-current={isSearch ? "page" : undefined}
        >
          <Search size={20} />
        </Link>
        <Link
          className={bottomItemClass(isProfile)}
          href="/profile"
          aria-label="Profile"
          aria-current={isProfile ? "page" : undefined}
        >
          <Sparkles size={20} />
        </Link>
        <Link
          className={bottomItemClass(isReels)}
          href="/"
          aria-label="Artifact reels"
          aria-current={isReels ? "page" : undefined}
        >
          <Clapperboard size={20} />
        </Link>
        <button
          className={bottomItemClass(false)}
          type="button"
          aria-label="Saved"
          onClick={() => onNotify?.("Saved artifacts are next")}
        >
          <Bookmark size={20} />
        </button>
      </nav>
    </>
  );
}
