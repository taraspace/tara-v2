import type { Metadata } from "next";

import { MarketingPageShell } from "@/components/marketing/marketing-page-shell";
import { SinceLive } from "@/components/marketing/since-live";
import { createPageMetadata } from "@/lib/seo";
import { REPO, REPO_URL, duration, getDeploys, getLanguages, median } from "@/lib/github-stats";

export const metadata: Metadata = createPageMetadata({
  title: "Languages and shipping speed",
  description: "What Tara is written in, and how long a merge to main takes to go live. Read live from GitHub.",
  path: "/languages",
});

export const revalidate = 600;

export default async function LanguagesPage() {
  const [languages, deploys] = await Promise.all([getLanguages(), getDeploys()]);
  const latest = deploys?.[0];
  const typical = deploys?.length ? median(deploys.map((d) => d.seconds)) : 0;

  return (
    <MarketingPageShell>
      <article className="max-w-3xl">
        <p className="text-xs font-medium uppercase tracking-[0.16em] text-muted-foreground">Built in the open</p>
        <h1 className="mt-4 text-4xl font-semibold leading-tight tracking-tight sm:text-5xl">
          What Tara is written in, and how fast it ships.
        </h1>
        <p className="mt-6 text-base leading-7 text-muted-foreground">
          Every number here is read from GitHub when this page is built, not typed in. The code is public at{" "}
          <a href={REPO_URL} className="text-foreground underline underline-offset-4 hover:no-underline">github.com/{REPO}</a>.
        </p>

        <section className="mt-12">
          <h2 className="text-xl font-semibold">Merge to live</h2>
          {latest && deploys ? (
            <>
              <div className="mt-4 grid gap-4 sm:grid-cols-3">
                <Stat label="Since the last update went live"><SinceLive liveAt={latest.liveAt} /></Stat>
                <Stat label="Last merge to live">{duration(latest.seconds)}</Stat>
                <Stat label={`Typical (median of ${deploys.length})`}>{duration(typical)}</Stat>
              </div>
              <p className="mt-4 text-sm leading-6 text-muted-foreground">
                From a commit landing on <code>main</code> to its production deploy finishing. A change with no new
                images deploys faster than one that rebuilds the core.
              </p>
              <ul className="mt-6 divide-y divide-border rounded-lg border border-border text-sm">
                {deploys.slice(0, 10).map((d) => (
                  <li key={d.sha} className="flex items-center justify-between gap-4 px-4 py-3">
                    <a href={`${REPO_URL}/commit/${d.sha}`} className="min-w-0 truncate hover:underline">{d.message}</a>
                    <span className="shrink-0 tabular-nums text-muted-foreground">{duration(d.seconds)}</span>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className="mt-4 text-sm text-muted-foreground">GitHub did not answer, so there are no deploy times to show right now.</p>
          )}
        </section>

        <section className="mt-12">
          <h2 className="text-xl font-semibold">Languages</h2>
          {languages ? (
            <>
              <div className="mt-4 flex h-3 overflow-hidden rounded-full bg-muted" role="img" aria-label="Share of code by language">
                {languages.slice(0, 8).map((l, i) => (
                  <div key={l.name} style={{ width: `${l.share * 100}%`, opacity: 1 - i * 0.11 }} className="bg-foreground" title={l.name} />
                ))}
              </div>
              <ul className="mt-4 divide-y divide-border text-sm">
                {languages.slice(0, 12).map((l) => (
                  <li key={l.name} className="flex justify-between py-2">
                    <span>{l.name}</span>
                    <span className="tabular-nums text-muted-foreground">{(l.share * 100).toFixed(1)}%</span>
                  </li>
                ))}
              </ul>
              <p className="mt-4 text-sm leading-6 text-muted-foreground">
                Share of bytes of code in the repository, as GitHub counts them. The engines brought in from their own
                repos (pentool, taraference, ringos, taralab) are included.
              </p>
            </>
          ) : (
            <p className="mt-4 text-sm text-muted-foreground">GitHub did not answer, so there is no language breakdown right now.</p>
          )}
        </section>
      </article>
    </MarketingPageShell>
  );
}

function Stat({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-border p-4">
      <div className="text-3xl font-semibold tracking-tight">{children}</div>
      <div className="mt-1 text-xs text-muted-foreground">{label}</div>
    </div>
  );
}
