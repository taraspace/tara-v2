import type { Metadata } from "next";

import { MarketingPageShell } from "@/components/marketing/marketing-page-shell";
import { createPageMetadata } from "@/lib/seo";

export const metadata: Metadata = createPageMetadata({
  title: "Usage Policy",
  description:
    "Rules for using Tara safely, lawfully, and constructively across private workspaces and public investigations.",
  path: "/usage-policy",
});

const updatedAt = "December 28, 2026";

export default function UsagePolicyPage() {
  return (
    <MarketingPageShell>
      <article className="max-w-3xl">
        <p className="text-xs font-medium uppercase tracking-[0.16em] text-muted-foreground">
          Last updated: {updatedAt}
        </p>
        <h1 className="mt-4 text-4xl font-semibold leading-tight tracking-tight sm:text-5xl">
          Usage Policy
        </h1>

        <div className="mt-8 space-y-8 text-base leading-7 text-muted-foreground">
          <section>
            <h2 className="text-xl font-semibold text-foreground">Purpose</h2>
            <p className="mt-3">
              TaraSpace is for constructive study, research, and project work:
              questions, notes, practice, plans, and follow-through.
              This Usage Policy explains what is allowed and what is not allowed
              when using Tara.
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-foreground">Allowed Use</h2>
            <ul className="mt-3 list-disc space-y-2 pl-6">
              <li>Studying topics and asking questions across subjects.</li>
              <li>Summarizing and comparing sources while checking important claims.</li>
              <li>Drafting notes and project plans.</li>
              <li>Using Tara for lawful work and seeking expert advice where needed.</li>
            </ul>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-foreground">Prohibited Use</h2>
            <p className="mt-3">You may not use Tara to plan, request, store, or facilitate:</p>
            <ul className="mt-3 list-disc space-y-2 pl-6">
              <li>Illegal activity, fraud, scams, money laundering, or evading sanctions.</li>
              <li>Violence, self-harm, exploitation, abuse, harassment, or stalking.</li>
              <li>Credential theft, phishing, malware, security bypasses, or unauthorized access.</li>
              <li>Collection or exposure of private information without consent.</li>
              <li>Impersonation, deceptive activity, spam, or manipulation.</li>
              <li>Infringing, misusing, or distributing content without rights.</li>
              <li>Attempts to bypass credit limits, payment checks, authorization checks, or account controls.</li>
              <li>Attempts to override system rules, security rules, or safety protections.</li>
            </ul>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-foreground">Payments And Account Access</h2>
            <ul className="mt-3 list-disc space-y-2 pl-6">
              <li>Do not use stolen payment details, make false payment claims, or misuse vouchers or promotions.</li>
              <li>Do not abuse account controls, team roles, or credit limits.</li>
            </ul>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-foreground">User Content</h2>
            <p className="mt-3">
              You are responsible for the questions, plans, notes, and other content
              you add to Tara. Do not upload content that you do not have the
              right to use, or content that violates this policy or someone
              else&apos;s rights.
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-foreground">Safety Boundaries</h2>
            <p className="mt-3">
              Tara is not a replacement for professional advice. Planning
              content may involve career, financial, legal, health, or personal
              decisions. You are responsible for your choices and should consult
              qualified professionals when needed.
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-foreground">Enforcement</h2>
            <p className="mt-3">
              We may suspend, disable, limit, remove content, or terminate
              access if we believe an account violates this Usage Policy,
              threatens user safety, compromises security, or creates legal or
              operational risk. We may preserve records when needed to
              investigate abuse, enforce this policy, or comply with law.
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-foreground">Reporting Abuse</h2>
            <p className="mt-3">
              To report abuse, security issues, or policy violations, contact{" "}
              <a className="text-accent hover:underline" href="mailto:contact@taraspace.space">
                contact@taraspace.space
              </a>
              .
            </p>
          </section>
        </div>
      </article>
    </MarketingPageShell>
  );
}
