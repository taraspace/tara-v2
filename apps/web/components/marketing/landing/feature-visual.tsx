import { CalendarDays, Check, FlaskConical, LayoutGrid, MessageSquarePlus, NotebookPen, Search, Star } from "lucide-react";

type FeatureVisualProps = { kind: "orbit" | "review" | "lsi" };

/** Illustrative product moments, with no interactive controls or live data. */
export function FeatureVisual({ kind }: FeatureVisualProps) {
  return (
    <figure className="group relative mb-7 flex h-52 flex-col items-center justify-center gap-1 overflow-hidden sm:mb-0 lg:mb-7" aria-label={kind === "orbit" ? "Tara opens Calendar in Orbit, beside the chat" : kind === "review" ? "A message to Tara becomes a review" : "An LSI research finding and questions waiting for answers"}>
      <div aria-hidden="true" className="relative h-44 w-64 text-sm">
        {kind === "orbit" && <>
          <div className="absolute left-0 top-3 w-32 -rotate-6 rounded-2xl bg-card p-3 shadow-sm transition-transform duration-500 group-hover:rotate-0 motion-reduce:transition-none">
            <p className="ml-auto w-fit rounded-lg bg-muted px-2 py-1 text-[11px] text-foreground">Plan my week</p>
            <p className="mt-2 text-[11px] leading-4 text-muted-foreground">Two meetings added. Opened Calendar.</p>
          </div>
          <div className="absolute right-0 top-9 flex h-36 w-48 overflow-hidden rounded-xl border border-border bg-background shadow-sm transition-transform duration-500 group-hover:-translate-y-2 motion-reduce:transition-none">
            <div className="flex w-9 flex-col items-center gap-2 border-r border-border py-2">
              <LayoutGrid className="mb-1 size-3.5 text-muted-foreground" strokeWidth={1.6} />
              <span className="relative grid size-6 place-items-center rounded-md bg-muted before:absolute before:-left-1.5 before:h-4 before:w-0.5 before:rounded-full before:bg-accent">
                <CalendarDays className="size-3.5 text-foreground" strokeWidth={1.6} />
              </span>
              <span className="grid size-6 place-items-center rounded-md">
                <NotebookPen className="size-3.5 text-muted-foreground" strokeWidth={1.6} />
              </span>
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between px-2.5 py-2">
                <p className="text-xs font-medium">Calendar</p>
                <span className="flex items-center gap-1 rounded-md bg-accent px-1.5 py-0.5 text-[9px] text-accent-foreground"><MessageSquarePlus className="size-2.5" />Add to chat</span>
              </div>
              <div className="px-2.5">
                <p className="text-[10px] text-muted-foreground">Monday</p>
                <p className="mt-1.5 rounded-md border-l-2 border-accent bg-muted px-2 py-1 text-[10px]">10:00 Design review</p>
                <p className="mt-1.5 rounded-md border-l-2 border-accent bg-muted px-2 py-1 text-[10px]">14:30 Call with Anna</p>
              </div>
            </div>
          </div>
        </>}
        {kind === "review" && <>
          <div className="absolute left-3 top-1 w-36 -rotate-6 rounded-2xl rounded-bl-sm bg-card p-3 shadow-sm transition-transform duration-500 group-hover:rotate-0 motion-reduce:transition-none">
            <p className="text-[11px] leading-4 text-foreground">The room was spotless and the staff so kind. Breakfast was cold though.</p>
          </div>
          <div className="absolute right-0 top-[4.5rem] w-44 rounded-xl border border-border bg-background p-3 shadow-sm transition-transform duration-500 group-hover:-translate-y-2 motion-reduce:transition-none">
            <p className="text-xs font-medium">Hotel Sakura</p>
            <p className="mt-1 flex gap-0.5">{[1, 2, 3, 4].map((n) => <Star key={n} className="size-3 fill-accent text-accent" />)}<Star className="size-3 text-muted-foreground/40" /></p>
            <p className="mt-2 flex items-center gap-1 text-[11px] text-muted-foreground"><Check className="size-3 text-accent" />Kind staff</p>
            <p className="mt-1 text-[11px] text-muted-foreground">Breakfast was cold</p>
          </div>
        </>}
        {kind === "lsi" && <>
          <div className="absolute left-5 top-1 flex h-36 w-28 -rotate-6 flex-col justify-between rounded-lg bg-card p-4 shadow-sm transition-transform duration-500 group-hover:rotate-0 motion-reduce:transition-none">
            <FlaskConical className="size-8 text-accent" strokeWidth={1} />
            <div><p className="font-[family-name:var(--font-landing-serif)] text-xl">LSI</p><p className="mt-1 text-[11px] text-muted-foreground">Research library</p></div>
          </div>
          <div className="absolute right-0 top-20 w-40 rounded-xl border border-border bg-background p-3 shadow-sm transition-transform duration-500 group-hover:-translate-y-2 motion-reduce:transition-none">
            <p className="flex items-center gap-2 text-xs font-medium"><Search className="size-4 text-accent" strokeWidth={1.4} />Findings</p>
            <p className="mt-3 text-[11px] text-muted-foreground">Questions waiting for answers</p>
            <p className="mt-2 flex items-center gap-1 text-[11px] text-muted-foreground"><Check className="size-3 text-accent" />Published research</p>
          </div>
        </>}
      </div>
      <figcaption className="text-[11px] leading-4 text-muted-foreground">Illustrative</figcaption>
    </figure>
  );
}
