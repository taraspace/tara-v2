/** What a Space shows while it is being fetched: the shape of what is coming, pulsing gently (still for people who
 * ask for less motion). */
import { Skeleton } from "@tara/ui/ui/skeleton";

const bone = "motion-reduce:animate-none";

function Status({ label, className, children }: { label: string; className: string; children: React.ReactNode }) {
  return <div role="status" aria-label={label} className={className}>{children}</div>;
}

/** Lines of writing. */
export function TextLoading({ label = "Loading" }: { label?: string }) {
  return <Status label={label} className="space-y-2.5">
    {["w-3/4", "w-full", "w-11/12", "w-2/3"].map((width) => <Skeleton key={width} className={`${bone} h-3 ${width}`} />)}
  </Status>;
}

/** A Space's pictures and files. */
export function FilesLoading() {
  return <Status label="Loading files" className="space-y-3">
    <Skeleton className={`${bone} h-10 rounded-lg`} />
    <div className="grid grid-cols-2 gap-3 @lg:grid-cols-3 @3xl:grid-cols-4 @5xl:grid-cols-5">{[0, 1, 2, 3, 4, 5].map((at) => <Skeleton key={at} className={`${bone} aspect-[4/3] rounded-xl`} />)}</div>
  </Status>;
}

/** The writing on a page not drawn yet: dark on the page's white, whatever the theme. */
export function PageLines() {
  return <div aria-hidden="true" className="absolute inset-0 space-y-[4%] p-[9%]">
    {["w-1/2", "w-full", "w-11/12", "w-full", "w-4/5", "w-full", "w-2/3"].map((width, at) => <Skeleton key={at} className={`${bone} h-[1.6%] bg-black/10 ${width}`} />)}
  </div>;
}

/** A page's outline while a PDF opens. */
export function PageLoading() {
  return <Status label="Opening the PDF" className="min-h-0 flex-1 overflow-hidden">
    <div className="relative mx-auto aspect-[1/1.414] w-full bg-white shadow-sm"><PageLines /></div>
  </Status>;
}
