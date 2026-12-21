import type { ComponentProps, ReactNode } from "react";
import Link from "next/link";
import { Newsreader } from "next/font/google";

import { ArrowLeftRight, Box, CalendarClock, CalendarDays, Code2, Cpu, Database, FolderOpen, Image, KeyRound, Mail, MessageCircle, NotebookPen, Paintbrush, Plug, Server, SquareTerminal, Users, UserSearch, Video, type LucideIcon } from "lucide-react";

import { MarketingFooter } from "@/components/marketing/marketing-footer";
import { MarketingNav } from "@/components/marketing/marketing-nav";
import { FeatureVisual } from "@/components/marketing/landing/feature-visual";
import { LandingInteractions } from "@/components/marketing/landing/landing-interactions";
import { explore, orbitApps, partners, providers, testimonials } from "@/components/marketing/landing/platform-data";
import { AwsLogo, BuilderstackLogo, E2bLogo, NirvanaLogo, NvidiaLogo, PolarLogo } from "@/components/marketing/landing/partner-logos";
import { Button } from "@tara/ui/ui/button";
import { cn } from "@/lib/utils";

const newsreader = Newsreader({ subsets: ["latin"], style: ["normal", "italic"], variable: "--font-landing-serif" });
const serif = "font-[family-name:var(--font-landing-serif)]";
const shell = "mx-auto max-w-6xl px-5 sm:px-8";
const heading = cn(serif, "text-balance text-4xl leading-[1.05] tracking-[-0.025em] sm:text-5xl");
const partnerLogos = {
  nvidia: NvidiaLogo,
  aws: AwsLogo,
  nirvana: NirvanaLogo,
  e2b: E2bLogo,
  polar: PolarLogo,
  builderstack: BuilderstackLogo,
};

const textLink = "inline-flex min-h-11 items-center gap-1 rounded-sm text-sm text-foreground underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
const isExternal = (href: string) => href.startsWith("http");
const externalProps = (href: string) => (isExternal(href) ? { target: "_blank", rel: "noreferrer" } : {});

const orbitIcons: Record<(typeof orbitApps)[number]["icon"], LucideIcon> = { notes: NotebookPen, calendar: CalendarDays, messages: MessageCircle, spaces: FolderOpen, artifacts: Box, pictures: Image, paint: Paintbrush, linux: SquareTerminal, code: Code2, secrets: KeyRound, servers: Server };
const providerIcons: Record<(typeof providers)[number]["icon"], LucideIcon> = { connectors: Plug, gateway: ArrowLeftRight, storage: Database, compute: Cpu };
const exploreIcons: Record<(typeof explore)[number]["icon"], LucideIcon> = { people: UserSearch, messages: MessageCircle, social: Users, booking: CalendarClock, meet: Video, mail: Mail };

type FeatureColumnProps = {
  kind: ComponentProps<typeof FeatureVisual>["kind"];
  title: string;
  href: string;
  linkLabel: string;
  headingId?: string;
  children: ReactNode;
};

/** Stacked on mobile and lg+; between sm and lg the visual sits beside the copy, which gets the wider track. */
function FeatureColumn({ kind, title, href, linkLabel, headingId, children }: FeatureColumnProps) {
  return (
    <div className="flex flex-col sm:grid sm:grid-cols-[minmax(16rem,2fr)_minmax(0,3fr)] sm:items-center sm:gap-8 lg:flex lg:items-stretch lg:gap-0">
      <FeatureVisual kind={kind} />
      <div className="min-w-0">
        <h2 id={headingId} className={cn(serif, "text-balance text-3xl sm:text-4xl")}>{title}</h2>
        {children}
        <Link href={href} className={cn(textLink, "mt-2")}>{linkLabel}<span aria-hidden="true">&rarr;</span></Link>
      </div>
    </div>
  );
}

export function PlatformLanding() {
  return (
    <div className={cn(newsreader.variable, "min-h-dvh bg-background text-foreground")}>
      <MarketingNav />
      <main id="landing">
        <LandingInteractions rootId="landing" />
        <section id="workspace" className={cn(shell, "scroll-mt-28 py-20 sm:py-28")}>
          <div className="landing-hero flex flex-col items-center text-center">
            <h1 className={cn(serif, "landing-rise max-w-3xl text-balance text-4xl leading-[1.05] tracking-[-0.035em] sm:text-5xl lg:text-6xl")}>
              A place to follow <em className="text-accent">your questions.</em>
            </h1>
            <p className="landing-rise mt-7 max-w-xl text-pretty text-lg leading-8 text-muted-foreground">
              TaraSpace is an AI-accelerated research infrastructure and workspace, with open data, tools and models in one ecosystem.
            </p>
            <div className="landing-rise mt-8 flex flex-wrap items-center justify-center gap-3">
              <Button nativeButton={false} render={<Link href="/chat" />} size="lg" variant="accent">Open workspace</Button>
              <Button nativeButton={false} render={<Link href="/docs" />} size="lg" variant="outline">Read documentation</Button>
            </div>
          </div>
        </section>

        <section id="testimonials" aria-labelledby="testimonials-heading" className="scroll-mt-20 border-t border-border">
          <div className={cn(shell, "py-16 sm:py-20")}>
            <div className="max-w-2xl">
              <p className="text-xs font-medium uppercase tracking-[0.18em] text-accent">Testimonials</p>
              <h2 id="testimonials-heading" className={cn(heading, "mt-3")}>Loved by <em>students.</em></h2>
              <p className="mt-4 max-w-xl text-sm leading-7 text-muted-foreground">Students are already using TaraSpace to experiment with ideas, connect with people who share their curiosity, and turn questions into projects. They tell us it is fast, and that one account gives them everything they need.</p>
            </div>
            <ul className="mt-10 grid gap-4 md:grid-cols-3">
              {testimonials.map((item) => (
                <li key={item.key} className="flex flex-col rounded-2xl border border-border bg-card p-6">
                  <span aria-hidden="true" className={cn(serif, "text-4xl leading-none text-accent")}>&ldquo;</span>
                  <p className={cn(serif, "mt-3 text-xl leading-snug")}>{item.title}</p>
                  <p className="mt-3 text-sm leading-7 text-muted-foreground">{item.body}</p>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section id="spaces" aria-labelledby="spaces-heading" className="scroll-mt-20">
          <div className={cn(shell, "pb-8 pt-16 sm:pb-10 sm:pt-20")}>
            <div className="grid gap-12 lg:grid-cols-3">
              <FeatureColumn kind="orbit" title="Interact with Orbit." href="/docs/concepts/orbit" linkLabel="See how Orbit works" headingId="spaces-heading">
                <p className="mt-3 max-w-md text-sm leading-7 text-muted-foreground">Your apps open beside the chat. Ask Tara to plan your week or write a note, and it opens the app and shows you the result.</p>
              </FeatureColumn>
              <FeatureColumn kind="review" title="Review anything." href="/reviews" linkLabel="Read reviews">
                <p className="mt-3 max-w-md text-sm leading-7 text-muted-foreground">Tell Tara how a hotel, a meal or a product was, in your own words and with a photo. It becomes a review anyone can find.</p>
              </FeatureColumn>
              <FeatureColumn kind="lsi" title="Discover LSI." href="/chat" linkLabel="Open LSI in workspace">
                <p className="mt-3 max-w-md text-sm leading-7 text-muted-foreground">Explore the public research library: findings that answer questions, and questions still waiting for answers.</p>
              </FeatureColumn>
            </div>
          </div>
        </section>

        <section id="explore" aria-labelledby="explore-heading" className="scroll-mt-20">
          <div className={cn(shell, "pb-16 pt-8 sm:pb-20 sm:pt-10")}>
            <h2 id="explore-heading" className={cn(heading, "max-w-2xl")}>And make the rest of your day <em>easier.</em></h2>
            <ul className="mt-10 grid gap-x-10 gap-y-8 sm:grid-cols-2 lg:grid-cols-3">
              {explore.map((item) => {
                const Icon = exploreIcons[item.icon];
                return (
                  <li key={item.key} className="flex flex-col">
                    <Icon aria-hidden="true" className="size-6 text-accent" strokeWidth={1.4} />
                    <h3 className={cn(serif, "mt-3 text-2xl")}>{item.title}</h3>
                    <p className="mt-2 max-w-sm text-sm leading-7 text-muted-foreground">{item.body}</p>
                    <Link href={item.href} className={cn(textLink, "mt-1 self-start")}>{item.linkLabel}<span aria-hidden="true">&rarr;</span></Link>
                  </li>
                );
              })}
            </ul>
          </div>
        </section>

        <section id="platform" aria-labelledby="platform-heading" className="scroll-mt-20 border-t border-border bg-card">
          <div className={cn(shell, "py-16 sm:py-20")}>
            <div className="max-w-2xl">
              <h2 id="platform-heading" className={heading}>Our <em>technology.</em></h2>
            </div>
            <div className="mt-12 grid gap-12 lg:grid-cols-3 lg:gap-10">
              <div>
                <h3 className={cn(serif, "text-3xl")}>Providers Manager</h3>
                <p className="mt-3 max-w-md text-sm leading-7 text-muted-foreground">Tara Provider Manager lets you manage the TaraSpace runtime: self-host it, or customize the Orbit Runtime in detail.</p>
                <ul className="mt-6 divide-y divide-border border-y border-border">
                  {providers.map((item) => {
                    const Icon = providerIcons[item.icon];
                    return (
                      <li key={item.name}>
                        <Link href={item.href} className="group grid grid-cols-[1.5rem_1fr_auto] items-start gap-4 py-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
                          <Icon aria-hidden="true" className="mt-0.5 size-5 text-accent" strokeWidth={1.5} />
                          <span className="block font-medium">{item.name}</span>
                          <span aria-hidden="true" className="mt-0.5 text-muted-foreground group-hover:text-foreground">&rarr;</span>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </div>
              <div>
                <h3 className={cn(serif, "text-3xl")}>Orbit Runtime</h3>
                <p className="mt-3 max-w-md text-sm leading-7 text-muted-foreground">Orbit Runtime is a runtime system that lets you bring your provider apps to Tara and run them, side by side with Tara&apos;s native apps.</p>
                <ul className="mt-6 space-y-4">
                  <li className="flex gap-3">
                    <span aria-hidden="true" className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-accent text-xs font-medium text-accent-foreground">1</span>
                    <span>
                      <span className="block font-medium">Run anywhere</span>
                      <span className="mt-1 block text-sm leading-6 text-muted-foreground">Web, terminal and API run the same actions.</span>
                    </span>
                  </li>
                  <li className="flex gap-3">
                    <span aria-hidden="true" className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-accent text-xs font-medium text-accent-foreground">2</span>
                    <span>
                      <span className="block font-medium">Agent ready</span>
                      <span className="mt-1 block text-sm leading-6 text-muted-foreground">Tara acts through the same actions you can use.</span>
                    </span>
                  </li>
                  <li className="flex gap-3">
                    <span aria-hidden="true" className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-accent text-xs font-medium text-accent-foreground">3</span>
                    <span>
                      <span className="block font-medium">Chain every app</span>
                      <span className="mt-1 block text-sm leading-6 text-muted-foreground">One reply can use many apps in a row.</span>
                    </span>
                  </li>
                </ul>
                <Link href="/docs/concepts/orbit" className={cn(textLink, "mt-4")}>How Orbit works<span aria-hidden="true">&rarr;</span></Link>
              </div>
              <div>
                <h3 className={cn(serif, "text-3xl")}>Taraspace native apps</h3>
                <p className="mt-3 max-w-md text-sm leading-7 text-muted-foreground">Explore apps by Tara and from developers.</p>
                <ul className="mt-6 grid grid-cols-3 gap-3 sm:grid-cols-4">
                  {orbitApps.map((app) => {
                    const Icon = orbitIcons[app.icon];
                    return (
                      <li key={app.name} className="flex flex-col items-center gap-2 rounded-xl border border-border bg-background px-2 py-4 text-center">
                        <Icon aria-hidden="true" className="size-5 text-accent" strokeWidth={1.5} />
                        <span className="text-xs">{app.name}</span>
                      </li>
                    );
                  })}
                </ul>
              </div>
            </div>
          </div>
        </section>

        <section id="partners" aria-labelledby="partners-heading" className="scroll-mt-20 border-t border-border">
          <div className={cn(shell, "py-16 sm:py-20")}>
            <h2 id="partners-heading" className={cn(heading, "max-w-2xl")}>Powered <em>by.</em></h2>
            <ul className="mt-10 grid gap-x-10 gap-y-8 sm:grid-cols-2 lg:grid-cols-3">
              {partners.map((partner) => {
                const Logo = partnerLogos[partner.logo];
                return (
                  <li key={partner.key} className="flex flex-col">
                    <a href={partner.href} {...externalProps(partner.href)} aria-label={partner.name} className="self-start rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
                      <Logo className="h-6 w-auto text-foreground" />
                    </a>
                    <h3 className={cn(serif, "mt-3 text-xl")}>{partner.name}</h3>
                  </li>
                );
              })}
            </ul>
          </div>
        </section>

      </main>
      <MarketingFooter />
    </div>
  );
}

