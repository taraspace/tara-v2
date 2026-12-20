import type { Metadata } from "next";
import Link from "next/link";

import { AuditForm } from "@/components/audit/audit-form";
import { MarketingPageShell } from "@/components/marketing/marketing-page-shell";
import { buttonVariants } from "@tara/ui/ui/button";

export const metadata: Metadata = {
  title: "Free website audit",
  description: "Paste a website's link and see what search engines see, whether a visitor can find the contact, the offer and a next step, and what is broken.",
};

export default function Page() {
  return (
    <MarketingPageShell>
      <div className="mx-auto max-w-3xl">
        <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Free website audit</h1>
        <p className="mt-3 max-w-2xl text-muted-foreground">
          Paste a link. Tara reads the home page and up to five more, checks them one by one, and tells you what to fix first: search basics, trust, and whether a visitor can find the contact, the offer and a next step.
        </p>
        <div className="mt-6">
          <AuditForm signedIn={false} />
        </div>
        <p className="mt-6 text-xs text-muted-foreground">
          Free, 5 a day from one place. No account, and nothing about the audit is kept except the site&apos;s name and score. It judges the HTML the site sends: pictures, speed and pages built in JavaScript are not looked at.
        </p>
        <div className="mt-10 rounded-xl border border-border bg-muted/40 p-6 text-center">
          <h2 className="text-lg font-medium">Keep your audits and ask Tara</h2>
          <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">Sign in to open the audit in Orbit beside a chat, keep each result, and ask Tara what to fix first.</p>
          <Link href="/login?next=/chat" className={`${buttonVariants({ variant: "accent" })} mt-4 min-h-10`}>Sign in</Link>
        </div>
      </div>
    </MarketingPageShell>
  );
}
