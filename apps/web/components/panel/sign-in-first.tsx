"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

/** What an app shows someone it cannot open for: nobody is known yet, a guest, or a sign-in that could not be read. `to` finishes "Sign in to …". */
export function SignInFirst({ viewer, to }: { viewer: "loading" | "guest" | "error"; to: string }) {
  const pathname = usePathname();
  if (viewer === "loading") return <p className="p-4 text-sm text-muted-foreground">Loading…</p>;
  return <p className="p-4 text-sm text-muted-foreground">
    <Link href={`/login?next=${encodeURIComponent(pathname)}`} className="text-foreground underline underline-offset-2">Sign in</Link> to {to}.
  </p>;
}
