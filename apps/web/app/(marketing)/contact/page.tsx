import type { Metadata } from "next";

import { contactEmail, socials } from "@/components/marketing/landing/platform-data";
import { MarketingPageShell } from "@/components/marketing/marketing-page-shell";
import { Button } from "@tara/ui/ui/button";
import { createPageMetadata } from "@/lib/seo";

export const metadata: Metadata = createPageMetadata({
  title: "Contact",
  description: "Write to TaraSpace about your account, a payment, a problem or an idea, by email or on GitHub, X and LinkedIn.",
  path: "/contact",
});

const reasons = [
  { title: "Help with your account", body: "Tell us the email you sign in with and what went wrong. Never send a password or a key." },
  { title: "Credit and payments", body: "Send the date and the amount, and we will look it up." },
  { title: "A problem or an idea", body: "Say what you did, what you expected and what happened. A screenshot helps." },
];

export default function ContactPage() {
  return (
    <MarketingPageShell>
      <article className="max-w-3xl">
        <p className="text-xs font-medium uppercase tracking-[0.16em] text-muted-foreground">Contact</p>
        <h1 className="mt-4 text-4xl font-semibold leading-tight tracking-tight sm:text-5xl">Write to us.</h1>
        <p className="mt-6 text-base leading-7 text-muted-foreground">
          TaraSpace is built by one person, who reads this inbox: <a className="text-accent hover:underline" href={`mailto:${contactEmail}`}>{contactEmail}</a>.
        </p>
        <Button nativeButton={false} render={<a href={`mailto:${contactEmail}`} />} size="lg" variant="accent" className="mt-6">Send an email</Button>
        <ul className="mt-12 space-y-8">
          {reasons.map((reason) => (
            <li key={reason.title}>
              <h2 className="text-xl font-semibold text-foreground">{reason.title}</h2>
              <p className="mt-2 text-base leading-7 text-muted-foreground">{reason.body}</p>
            </li>
          ))}
        </ul>
        <h2 className="mt-12 text-xl font-semibold text-foreground">Follow the work</h2>
        <ul className="mt-3 flex flex-wrap gap-x-6 gap-y-2">
          {socials.map((link) => (
            <li key={link.href}><a href={link.href} target="_blank" rel="noreferrer" className="inline-flex min-h-10 items-center text-foreground underline underline-offset-4 hover:no-underline">{link.label}</a></li>
          ))}
        </ul>
      </article>
    </MarketingPageShell>
  );
}
