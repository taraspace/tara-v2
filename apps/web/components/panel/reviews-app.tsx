"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowLeft, ExternalLink, Minus, PenLine, Plus, RefreshCw, Search, Star, User } from "lucide-react";

import { AppBar } from "@/components/panel/app-bar";
import { useAct } from "@/components/panel/use-act";
import { Button } from "@tara/ui/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@tara/ui/ui/dialog";
import { Input } from "@tara/ui/ui/input";
import { Label } from "@tara/ui/ui/label";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { Textarea } from "@tara/ui/ui/textarea";
import { errorText } from "@/lib/api";
import { KINDS, lines, reviewsClient, stars, type Entity, type Kind, type KindSuggestion, type RelatedEntity, type Review, type ReviewDraft, type ReviewVersion } from "@/lib/reviews/client";
import { dimensionsFor, relationshipsFor } from "@/lib/reviews/templates";
import { usePanelStore } from "@/stores/panel-store";
import { useWorkspaceStore } from "@/stores/workspace-store";

/** What a new review starts with when it is written from a thing's page. */
type About = { kind: string; name: string; place: string | null };
type Form = { review?: Review; about?: About; draft?: ReviewDraft };

const SELECT = "h-9 w-full rounded-lg border border-input bg-background px-2 text-sm capitalize outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** Filled and empty stars, drawn rather than typed, so they stay crisp at any size. */
function StarRow({ value, size = 14, label }: { value: number; size?: number; label?: string }) {
  return <span className="inline-flex items-center gap-0.5" role="img" aria-label={label ?? `${value} of 5 stars`}>
    {[1, 2, 3, 4, 5].map((at) => <Star key={at} aria-hidden="true" width={size} height={size}
      className={value >= at - 0.25 ? "fill-accent text-accent" : value >= at - 0.75 ? "fill-accent/40 text-accent" : "text-muted-foreground/30"} />)}
  </span>;
}

/** A round badge with the first letter of a name. */
function Initial({ name, className = "" }: { name: string; className?: string }) {
  return <span aria-hidden="true" className={`grid size-8 shrink-0 place-items-center rounded-full bg-accent/15 text-xs font-semibold text-accent uppercase ${className}`}>{name.trim().charAt(0) || "?"}</span>;
}

const RECOMMENDS: Record<string, string> = { recommend: "Recommends", neutral: "Neutral", not_recommend: "Doesn't recommend" };

/** Reviews in Orbit: what members wrote, one page per reviewed thing, and your own. */
export function ReviewsApp({ bar }: { bar: HTMLElement | null }) {
  const viewer = useWorkspaceStore((state) => state.viewer.status);
  const item = usePanelStore((state) => state.item);
  const setItem = usePanelStore((state) => state.setItem);
  const pathname = usePathname();
  const [form, setForm] = useState<Form>();

  if (viewer === "loading") return <p className="p-4 text-sm text-muted-foreground">Loading…</p>;
  if (viewer !== "user") return <p className="p-4 text-sm text-muted-foreground">
    <Link href={`/login?next=${encodeURIComponent(pathname)}`} className="text-foreground underline underline-offset-2">Sign in</Link> to read and write reviews.
  </p>;
  if (form) return <ReviewForm {...form} onBack={() => setForm(undefined)} onSaved={(next) => { setForm(undefined); setItem(next); }} />;
  if (item === "drafts") return <DraftsList bar={bar} onResume={(draft) => setForm(draft ? { draft } : {})} />;
  return <List key={item ?? "all"} item={item} bar={bar} onForm={setForm} />;
}

function List({ item, bar, onForm }: { item: string | null; bar: HTMLElement | null; onForm: (form: Form) => void }) {
  const changed = usePanelStore((state) => state.changed);
  const looking = usePanelStore((state) => state.active === "reviews");
  const setItem = usePanelStore((state) => state.setItem);
  const [typed, setTyped] = useState("");
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<Kind | "">("");
  const [again, setAgain] = useState(0);
  const [loaded, setLoaded] = useState<{ entity?: Entity; reviews: Review[]; related?: RelatedEntity[] }>();
  const [loadProblem, setLoadProblem] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const reload = () => setAgain((count) => count + 1);

  useEffect(() => {
    if (!looking) return;
    let stale = false;
    const load = item === null ? reviewsClient.search(query, kind).then((reviews) => ({ reviews }))
      : item === "" ? reviewsClient.mine().then((reviews) => ({ reviews }))
        : reviewsClient.entityBySlug(item).then(
          ({ entity, reviews, related }) => ({ entity, reviews, related }),
          () => reviewsClient.read(item).then(({ reviews }) => ({ reviews })),
        );
    load.then(
      (found) => { if (!stale) { setLoaded(found); setLoadProblem(null); } },
      (failure) => { if (!stale) { setLoaded(undefined); setLoadProblem(errorText(failure)); } },
    );
    return () => { stale = true; };
  }, [item, query, kind, looking, changed, again]);

  const entity = loaded?.entity;
  const related = loaded?.related;
  const pageAbout: About | undefined = entity
    ? { kind: entity.type, name: entity.name, place: entity.location }
    : undefined;
  const search = (submit: FormEvent) => {
    submit.preventDefault();
    setQuery(typed.trim());
    reload();
  };

  return <ScrollArea className="flex-1">
    <AppBar slot={bar} menu={[
      { label: "My reviews", icon: User, onSelect: () => setItem("") },
      { label: "My drafts", icon: PenLine, onSelect: () => setItem("drafts") },
      { label: "Refresh", icon: RefreshCw, onSelect: reload },
    ]}>
      <Button type="button" size="xs" variant="accent" onClick={() => onForm({ about: pageAbout })}><PenLine aria-hidden="true" />Write</Button>
    </AppBar>
    <div className="@container mx-auto w-full max-w-xl space-y-4 p-4">
      {item === null ? <div className="space-y-3">
        <div>
          <h2 className="text-xl font-semibold tracking-tight">Reviews</h2>
          <p className="text-sm text-muted-foreground">What members say about places, people and things.</p>
        </div>
        <form onSubmit={search} className="relative">
          <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input aria-label="Search reviews" placeholder="Search reviews" maxLength={200} className="h-10 rounded-full pl-9" value={typed} onChange={(change) => setTyped(change.target.value)} />
        </form>
        <div className="-mx-4 flex gap-1.5 overflow-x-auto px-4 pb-1" role="radiogroup" aria-label="Kind">
          {([["", "All"], ...KINDS.map((name) => [name, name])] as [Kind | "", string][]).map(([value, label]) => (
            <button key={value} type="button" role="radio" aria-checked={kind === value} onClick={() => setKind(value)}
              className={`h-8 shrink-0 rounded-full border px-3 text-xs font-medium capitalize outline-none focus-visible:ring-2 focus-visible:ring-ring ${kind === value ? "border-accent bg-accent text-accent-foreground" : "border-border bg-card text-muted-foreground hover:text-foreground"}`}>{label}</button>
          ))}
        </div>
      </div> : <div className="flex items-center gap-1">
        <Button type="button" size="icon-xs" variant="ghost" aria-label="Back to all reviews" onClick={() => setItem(null)}><ArrowLeft aria-hidden="true" /></Button>
        <h3 className="min-w-0 truncate text-sm font-medium">{item === "" ? "My reviews" : entity?.name ?? "Reviews"}</h3>
      </div>}
      {entity ? <section className="space-y-3 rounded-2xl border border-border bg-gradient-to-br from-accent/10 via-card to-card p-4">
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{entity.type}{entity.location ? ` · ${entity.location}` : ""}</p>
            <h2 className="text-xl font-semibold tracking-tight break-words">{entity.name}</h2>
          </div>
          <div className="shrink-0 text-right">
            <p className="text-3xl leading-none font-semibold tabular-nums">{entity.average.toFixed(1)}</p>
            <StarRow value={entity.average} size={12} label={`${entity.average.toFixed(1)} of 5 stars`} />
            <p className="mt-0.5 text-xs text-muted-foreground">{entity.reviewCount === 1 ? "1 review" : `${entity.reviewCount} reviews`}</p>
          </div>
        </div>
        {loaded?.reviews.length ? <div className="space-y-1" aria-label="How the ratings spread">
          {[5, 4, 3, 2, 1].map((count) => {
            const total = loaded.reviews.length;
            const have = loaded.reviews.filter((entry) => entry.stars === count).length;
            return <div key={count} className="flex items-center gap-2 text-xs text-muted-foreground">
              <span className="w-3 tabular-nums">{count}</span>
              <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted"><span className="block h-full rounded-full bg-accent" style={{ width: `${(have / total) * 100}%` }} /></span>
              <span className="w-5 text-right tabular-nums">{have}</span>
            </div>;
          })}
        </div> : null}
        {entity.description ? <p className="text-sm break-words text-muted-foreground">{entity.description}</p> : null}
        {entity.website ? <a className="inline-flex items-center gap-1 text-xs break-all text-muted-foreground underline-offset-2 outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring" href={entity.website} target="_blank" rel="noreferrer"><ExternalLink aria-hidden="true" className="size-3" />{entity.website.replace(/^https?:\/\//, "")}</a> : null}
        {related?.length ? <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs text-muted-foreground">Related</span>
          {related.map((peer) => <button key={peer.id} type="button" className="rounded-full border border-border bg-background px-2.5 py-0.5 text-xs outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring" onClick={() => setItem(peer.slug)}>{peer.name}</button>)}
        </div> : null}
        <div className="flex gap-1">
          <Button type="button" size="xs" variant="ghost" onClick={() => setEditing((open) => !open)}>{editing ? "Close" : "Edit page info"}</Button>
        </div>
        {editing ? <EditEntityForm entity={entity} onDone={() => { setEditing(false); reload(); }} onCancel={() => setEditing(false)} /> : null}
      </section> : null}
      {loadProblem ? <p role="alert" className="text-sm text-destructive">{loadProblem}</p> : null}
      {!loaded && !loadProblem ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
      {loaded && !loaded.reviews.length ? <div className="grid place-items-center gap-1 rounded-2xl border border-dashed border-border px-4 py-10 text-center">
        <Star aria-hidden="true" className="size-6 text-muted-foreground/50" />
        <p className="text-sm text-muted-foreground">
          {item === "" ? "You have not written a review. Tell Tara how something was, or press Write." : query || kind ? "Nothing matches." : "No reviews yet."}
        </p>
      </div> : null}
      <ul className="space-y-3">
        {loaded?.reviews.map((review) => <Card key={review.id} review={review} onItem={item ? undefined : () => setItem(review.item)} onEdit={() => onForm({ review })} onDone={reload} compact={!item} />)}
      </ul>
    </div>
  </ScrollArea>;
}

function Card({ review, onItem, onEdit, onDone, compact }: { review: Review; onItem?: () => void; onEdit: () => void; onDone: () => void; compact?: boolean }) {
  const { busy, problem, act } = useAct(onDone);
  const [report, setReport] = useState<"asking" | "sent">();
  const [showingHistory, setShowingHistory] = useState(false);
  const [versions, setVersions] = useState<ReviewVersion[] | null>(null);
  const when = new Date(review.createdAt).toLocaleDateString([], { year: "numeric", month: "short", day: "numeric" });

  const toggleHistory = () => {
    if (showingHistory) {
      setShowingHistory(false);
      return;
    }
    setShowingHistory(true);
    if (versions === null) {
      void reviewsClient.history(review.id).then(setVersions, () => setVersions([]));
    }
  };

  const place = `${review.itemName}${review.place ? ` · ${review.place}` : ""}`;
  return <li className="space-y-2.5 rounded-2xl border border-border bg-card p-4 text-sm shadow-xs">
    <div className="flex items-center gap-2.5">
      <Initial name={review.author.name} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{review.author.name}</p>
        <p className="truncate text-xs text-muted-foreground">{when}{review.edited ? " · edited" : ""}{!compact && review.experienceDate ? ` · visited ${review.experienceDate}` : ""}</p>
      </div>
      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-accent/15 px-2 py-0.5 text-xs font-semibold text-accent tabular-nums"><Star aria-hidden="true" className="size-3 fill-current" />{review.stars}.0</span>
    </div>
    {onItem && review.status === "live"
      ? <button type="button" onClick={onItem} className="block max-w-full truncate rounded text-left text-xs font-medium text-muted-foreground underline-offset-2 outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring">{place}</button>
      : onItem ? <p className="truncate text-xs font-medium text-muted-foreground">{place}</p> : null}
    <div className="space-y-1">
      <StarRow value={review.stars} size={13} label={`${review.stars} of 5 stars`} />
      {compact && onItem
        ? <button type="button" onClick={onItem} title="Open the full review" className="block max-w-full truncate rounded text-left text-base font-semibold outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">{review.title}</button>
        : <p className="text-base font-semibold break-words">{review.title}</p>}
    </div>
    <p className={`break-words whitespace-pre-wrap text-foreground/90${compact ? " line-clamp-3" : ""}`}>{review.body}</p>
    {!compact && <>
      {review.recommendation || review.price || review.context.relationship ? <div className="flex flex-wrap gap-1.5">
        {review.recommendation ? <span className="rounded-full border border-border px-2 py-0.5 text-xs">{RECOMMENDS[review.recommendation] ?? review.recommendation}</span> : null}
        {review.price ? <span className="rounded-full border border-border px-2 py-0.5 text-xs">Paid {review.price.amount} {review.price.currency}</span> : null}
        {review.context.relationship ? <span className="rounded-full border border-border px-2 py-0.5 text-xs capitalize">{review.context.relationship}</span> : null}
      </div> : null}
      {review.pros.length || review.cons.length ? <div className="grid gap-2 @sm:grid-cols-2">
        {review.pros.length ? <ul className="space-y-0.5 rounded-xl bg-muted/50 p-2.5 text-xs">
          {review.pros.map((line, at) => <li key={at} className="flex gap-1.5 break-words"><Plus aria-hidden="true" className="mt-0.5 size-3 shrink-0 text-accent" /><span>{line}</span></li>)}
        </ul> : null}
        {review.cons.length ? <ul className="space-y-0.5 rounded-xl bg-muted/50 p-2.5 text-xs">
          {review.cons.map((line, at) => <li key={at} className="flex gap-1.5 break-words"><Minus aria-hidden="true" className="mt-0.5 size-3 shrink-0 text-destructive" /><span>{line}</span></li>)}
        </ul> : null}
      </div> : null}
      {review.dimensions.length ? <div className="space-y-1.5">
        {review.dimensions.map((entry) => <div key={entry.id} className="space-y-0.5">
          <div className="flex items-center gap-2 text-xs">
            <span className="w-24 shrink-0 truncate capitalize text-muted-foreground">{entry.id}</span>
            <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted"><span className="block h-full rounded-full bg-accent" style={{ width: `${(entry.score / 5) * 100}%` }} /></span>
            <span className="w-6 text-right tabular-nums">{entry.score}/5</span>
          </div>
          {entry.note ? <p className="pl-[6.5rem] text-xs break-words text-muted-foreground">{entry.note}</p> : null}
        </div>)}
      </div> : null}
    </>}
    {review.status === "hidden" ? <p className="text-xs text-destructive">Hidden after reports. Only you can see it.</p> : null}
    {review.status === "archived" ? <p className="text-xs text-muted-foreground">Taken down. Only you can see it.</p> : null}
    {problem ? <p role="alert" className="text-xs text-destructive">{problem}</p> : null}
    {showingHistory ? <div className="space-y-1 rounded-lg bg-muted/40 p-2">
      <p className="text-xs font-medium">Past versions</p>
      {versions === null ? <p className="text-xs text-muted-foreground">Loading…</p> : null}
      {versions !== null && !versions.length ? <p className="text-xs text-muted-foreground">No earlier versions.</p> : null}
      {versions?.map((entry, at) => (
        <p key={at} className="text-xs break-words text-muted-foreground">
          <span className="text-foreground">{stars(entry.stars)}</span> · {entry.title} · {new Date(entry.editedAt).toLocaleDateString([], { year: "numeric", month: "short", day: "numeric" })}
          <br />{entry.body}
        </p>
      ))}
    </div> : null}
    <div className="flex gap-1">
      {review.mine ? <>
        <Button type="button" size="xs" variant="ghost" onClick={onEdit}>Edit</Button>
        {review.edited ? <Button type="button" size="xs" variant="ghost" onClick={toggleHistory}>{showingHistory ? "Hide history" : "History"}</Button> : null}
        {review.status === "hidden" ? null : <Button type="button" size="xs" variant="ghost" disabled={busy} onClick={() => void act(() => reviewsClient.update(review.id, { archived: review.status === "live" }))}>{review.status === "live" ? "Take down" : "Put back"}</Button>}
      </> : report === "sent" ? <p className="text-xs text-muted-foreground">Reported.</p>
        : <Button type="button" size="xs" variant="ghost" disabled={busy} onClick={() => {
          if (report !== "asking") return setReport("asking");
          void act(async () => { await reviewsClient.report(review.id); setReport("sent"); });
        }}>{report === "asking" ? "Press again to report" : "Report"}</Button>}
    </div>
  </li>;
}

function EditEntityForm({ entity, onDone, onCancel }: { entity: Entity; onDone: () => void; onCancel: () => void }) {
  const [description, setDescription] = useState(entity.description);
  const [website, setWebsite] = useState(entity.website);
  const [imageUrl, setImageUrl] = useState(entity.imageUrl);
  const [location, setLocation] = useState(entity.location ?? "");
  const [parentId, setParentId] = useState<string | null>(entity.parentEntityId);
  const [parentSearch, setParentSearch] = useState("");
  const [parentResults, setParentResults] = useState<Entity[] | null>(null);
  const { busy, problem, act } = useAct(onDone);

  useEffect(() => {
    if (!parentSearch.trim()) return;
    const timer = setTimeout(() => {
      reviewsClient.entities(parentSearch.trim()).then(setParentResults, () => {});
    }, 400);
    return () => clearTimeout(timer);
  }, [parentSearch]);

  const save = (submit: FormEvent) => {
    submit.preventDefault();
    if (busy) return;
    void act(async () => {
      await reviewsClient.updateEntity(entity.id, {
        description, website, imageUrl,
        ...(entity.type === "person" ? {} : { location }),
        parentEntityId: parentId,
      });
    });
  };

  return <form onSubmit={save} className="space-y-2 rounded-xl border border-border p-3">
    <Textarea aria-label="About this page" placeholder="What is this? (public facts only — no phone numbers or emails)" rows={3} maxLength={2000} value={description} onChange={(change) => setDescription(change.target.value)} />
    <Input aria-label="Website" placeholder="Website https://…" maxLength={500} value={website} onChange={(change) => setWebsite(change.target.value)} />
    <Input aria-label="Picture URL" placeholder="Picture URL https://…" maxLength={500} value={imageUrl} onChange={(change) => setImageUrl(change.target.value)} />
    {entity.type === "person"
      ? <p className="text-xs text-muted-foreground">Locations stay off person pages. A portfolio link above is fine.</p>
      : <Input aria-label="Location" placeholder="City or area" maxLength={120} value={location} onChange={(change) => setLocation(change.target.value)} />}
    <div className="space-y-1">
      <Input aria-label="Parent page" placeholder="Part of… (search a company or group)" maxLength={200} value={parentSearch} onChange={(change) => setParentSearch(change.target.value)} />
      {parentId ? <p className="text-xs text-muted-foreground">Inside another page. <button type="button" className="underline underline-offset-2" onClick={() => setParentId(null)}>Remove</button></p> : null}
      {parentResults?.filter((page) => page.id !== entity.id).slice(0, 5).map((page) => (
        <button key={page.id} type="button" onClick={() => { setParentId(page.id); setParentSearch(""); setParentResults(null); }}
          className="block w-full truncate rounded px-1 py-0.5 text-left text-xs outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring">
          <span className="capitalize text-muted-foreground">{page.type}</span> · {page.name}
        </button>
      ))}
    </div>
    {problem ? <p role="alert" className="text-xs text-destructive">{problem}</p> : null}
    <div className="flex gap-1">
      <Button type="submit" size="xs" variant="accent" disabled={busy}>{busy ? "Saving…" : "Save page info"}</Button>
      <Button type="button" size="xs" variant="ghost" onClick={onCancel}>Cancel</Button>
    </div>
  </form>;
}

function DraftsList({ bar, onResume }: { bar: HTMLElement | null; onResume: (draft?: ReviewDraft) => void }) {  const looking = usePanelStore((state) => state.active === "reviews");
  const changed = usePanelStore((state) => state.changed);
  const setItem = usePanelStore((state) => state.setItem);
  const [again, setAgain] = useState(0);
  const [drafts, setDrafts] = useState<ReviewDraft[]>();
  const [deleting, setDeleting] = useState<ReviewDraft | null>(null);
  const [loadProblem, setLoadProblem] = useState<string | null>(null);
  const { busy, problem, act } = useAct(() => setAgain((count) => count + 1));

  useEffect(() => {
    if (!looking) return;
    let stale = false;
    reviewsClient.drafts().then(
      (found) => { if (!stale) { setDrafts(found); setLoadProblem(null); } },
      (failure) => { if (!stale) setLoadProblem(errorText(failure)); },
    );
    return () => { stale = true; };
  }, [looking, changed, again]);

  const remove = (id: string) => {
    setDeleting(null);
    void act(async () => {
      await reviewsClient.deleteDraft(id);
    });
  };

  return <ScrollArea className="flex-1">
    <AppBar slot={bar} menu={[
      { label: "All reviews", icon: ArrowLeft, onSelect: () => setItem(null) },
      { label: "Refresh", icon: RefreshCw, onSelect: () => setAgain((count) => count + 1) },
    ]}>
      <Button type="button" size="xs" variant="accent" onClick={() => onResume()}><PenLine aria-hidden="true" />Write</Button>
    </AppBar>
    <div className="mx-auto w-full max-w-xl space-y-3 p-4">
      <h2 className="text-xl font-semibold tracking-tight">My drafts</h2>
      <p className="text-xs text-muted-foreground">Private until published. The composer autosaves here.</p>
      {problem || loadProblem ? <p role="alert" className="text-sm text-destructive">{problem ?? loadProblem}</p> : null}
      {!drafts && !loadProblem ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
      {drafts && !drafts.length ? <p className="text-sm text-muted-foreground">No drafts. Start writing and it keeps itself.</p> : null}
      <ul className="space-y-3">
        {drafts?.map((entry) => <li key={entry.id} className="space-y-1.5 rounded-2xl border border-dashed border-border bg-card p-4 text-sm">
          <p className="font-medium break-words">{entry.itemName || entry.title || "Untitled draft"}</p>
          <p className="text-xs text-muted-foreground">
            {entry.kind ? <span className="capitalize">{entry.kind}</span> : "no kind yet"}
            {entry.stars ? ` · ${stars(entry.stars)}` : ""} · {new Date(entry.updatedAt).toLocaleDateString([], { year: "numeric", month: "short", day: "numeric" })}
          </p>
          <div className="flex gap-1">
            <Button type="button" size="xs" variant="outline" onClick={() => onResume(entry)}>Resume</Button>
            <Button type="button" size="xs" variant="ghost" disabled={busy} onClick={() => setDeleting(entry)}>Delete</Button>
          </div>
        </li>)}
      </ul>
    </div>
    <Dialog open={deleting !== null} onOpenChange={(open) => { if (!open) setDeleting(null); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Delete this draft?</DialogTitle>
          <DialogDescription>{deleting?.itemName || deleting?.title || "Untitled draft"} will be gone for good.</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => setDeleting(null)}>Cancel</Button>
          <Button type="button" variant="destructive" onClick={() => { if (deleting) remove(deleting.id); }}>Delete</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </ScrollArea>;
}

function ReviewForm({ review, about, draft, onBack, onSaved }: Form & { onBack: () => void; onSaved: (item: string) => void }) {
  const [kind, setKind] = useState<Kind>(review?.kind ?? draft?.kind ?? about?.kind ?? "place");
  const [kindTouched, setKindTouched] = useState(false);
  const [kindOptions, setKindOptions] = useState<string[]>([...KINDS]);
  const [suggestion, setSuggestion] = useState<KindSuggestion | null>(null);
  const [name, setName] = useState(review?.itemName ?? draft?.itemName ?? about?.name ?? "");
  const [place, setPlace] = useState(review?.place ?? draft?.place ?? about?.place ?? "");
  const [pageId, setPageId] = useState<string | null>(review?.entityId ?? draft?.entityId ?? null);
  const [pageSearch, setPageSearch] = useState("");
  const [pageResults, setPageResults] = useState<Entity[] | null>(null);
  const [rating, setRating] = useState(String(review?.stars ?? draft?.stars ?? ""));
  const [title, setTitle] = useState(review?.title ?? draft?.title ?? "");
  const [body, setBody] = useState(review?.body ?? draft?.body ?? "");
  const [pros, setPros] = useState(review?.pros.join("\n") ?? draft?.pros.join("\n") ?? "");
  const [cons, setCons] = useState(review?.cons.join("\n") ?? draft?.cons.join("\n") ?? "");
  const [amount, setAmount] = useState(String(review?.price?.amount ?? draft?.price?.amount ?? ""));
  const [currency, setCurrency] = useState(review?.price?.currency ?? draft?.price?.currency ?? "USD");
  // A review that already hides the name keeps doing so.
  const [anonymous, setAnonymous] = useState(review?.author.name === "Anonymous" || draft?.anonymous === true);
  const [draftId, setDraftId] = useState<string | null>(draft?.id ?? null);
  const [savedAt, setSavedAt] = useState<string | null>(draft ? draft.updatedAt : null);
  const [autosaveProblem, setAutosaveProblem] = useState<string | null>(null);
  const [relationship, setRelationship] = useState(review?.context.relationship ?? draft?.context.relationship ?? "");
  const [duration, setDuration] = useState(review?.context.duration ?? draft?.context.duration ?? "");
  const [firstHand, setFirstHand] = useState(review?.context.firstHand ?? draft?.context.firstHand ?? null);
  const [recommendation, setRecommendation] = useState(review?.recommendation ?? draft?.recommendation ?? "");
  const [dims, setDims] = useState<{ id: string; score: number; note: string }[]>(() => {
    const kept = review?.dimensions ?? draft?.dimensions ?? [];
    if (kept.length) return kept.map((entry) => ({ id: entry.id, score: entry.score, note: entry.note }));
    return dimensionsFor(review?.kind ?? draft?.kind ?? about?.kind ?? "place").map((id) => ({ id, score: 0, note: "" }));
  });
  const retargetDims = (nextTag: string) => {
    const fresh = dimensionsFor(nextTag);
    setDims((current) => {
      const kept = new Map(current.map((entry) => [entry.id, entry]));
      return fresh.map((id) => kept.get(id) ?? { id, score: 0, note: "" });
    });
  };
  const [experienceDate, setExperienceDate] = useState(review?.experienceDate ?? draft?.experienceDate ?? "");
  const done = useRef(false);
  const saved = useRef("");
  const { busy, problem, act } = useAct(() => onSaved(saved.current));
  /** The same until the fields change or the post worked. */
  const key = useRef<string | null>(null);
  const changed = () => { key.current = null; };
  const tag = kind.trim().toLowerCase();
  const kindOk = /^[a-z0-9-]{1,30}$/.test(tag);
  const ready = Boolean(name.trim() && title.trim() && body.trim() && rating && kindOk);

  useEffect(() => {
    let stale = false;
    reviewsClient.kinds().then(
      (entries) => { if (!stale && entries.length) setKindOptions([...new Set([...KINDS, ...entries.map((entry) => entry.kind)])]); },
      () => {},
    );
    return () => { stale = true; };
  }, []);

  useEffect(() => {
    if (review || kindTouched || !name.trim()) return;
    const timer = setTimeout(() => {
      reviewsClient.suggest(name.trim(), place.trim()).then(
        (found) => { setSuggestion(found[0] && found[0].kind !== tag ? found[0] : null); },
        () => {},
      );
    }, 500);
    return () => clearTimeout(timer);
  }, [review, kindTouched, name, place, tag]);

  useEffect(() => {
    if (review || !pageSearch.trim()) return;
    const timer = setTimeout(() => {
      reviewsClient.entities(pageSearch.trim()).then(
        (found) => { setPageResults(found); },
        () => {},
      );
    }, 400);
    return () => clearTimeout(timer);
  }, [review, pageSearch]);

  const templateRels = relationshipsFor(tag);

  const pickPage = (page: Entity) => {
    setPageId(page.id);
    setKind(page.type);
    setKindTouched(true);
    retargetDims(page.type);
    setName(page.name);
    setPlace(page.location ?? "");
    setPageSearch("");
    setPageResults(null);
    setSuggestion(null);
  };

  const liveDims = dims.filter((entry) => entry.score >= 1 && entry.score <= 5 && entry.id.trim()).map((entry) => ({
    id: entry.id.trim().toLowerCase(), score: entry.score, note: entry.note.trim(),
  }));

  const snapshot = () => ({
    kind: tag, entityId: pageId, itemName: name.trim(), place: place.trim(), title: title.trim(), body: body.trim(),
    stars: rating ? Number(rating) : null,
    pros: lines(pros), cons: lines(cons), price: amount ? { amount: Number(amount), currency: currency.trim() } : null, anonymous,
    context: { relationship: relationship.trim(), duration: duration.trim(), firstHand },
    recommendation: recommendation || null,
    dimensions: liveDims,
    experienceDate: experienceDate.trim() || null,
  });

  // Autosave: a private draft, never published, never asking.
  useEffect(() => {
    if (review || done.current) return;
    if (!name.trim() && !title.trim() && !body.trim()) return;
    const timer = setTimeout(() => {
      reviewsClient.saveDraft({ draftId, ...snapshot() }).then(
        (saved) => { setDraftId(saved.id); setSavedAt(saved.updatedAt); setAutosaveProblem(null); },
        (failure) => { setAutosaveProblem(errorText(failure)); },
      );
    }, 1500);
    return () => clearTimeout(timer);
  });

  const save = (submit: FormEvent) => {
    submit.preventDefault();
    if (busy || !ready) return;
    done.current = true;
    const fields = {
      kind: tag, entityId: pageId, itemName: name.trim(), place: place.trim(), title: title.trim(), body: body.trim(), stars: Number(rating),
      pros: lines(pros), cons: lines(cons), price: amount ? { amount: Number(amount), currency: currency.trim() } : null, anonymous,
      context: { relationship: relationship.trim(), duration: duration.trim(), firstHand },
      recommendation: recommendation || null,
      dimensions: liveDims,
      experienceDate: experienceDate.trim() || null,
    };
    void act(async () => {
      if (review) {
        const { item, status } = await reviewsClient.update(review.id, fields);
        saved.current = status === "live" ? item : "";
        return;
      }
      key.current ??= crypto.randomUUID();
      if (draftId) {
        await reviewsClient.saveDraft({ draftId, ...fields });
        saved.current = (await reviewsClient.publishDraft(draftId, key.current)).item;
        return;
      }
      saved.current = (await reviewsClient.post(fields, key.current)).item;
    });
  };

  const discard = () => void act(async () => {
    if (draftId) await reviewsClient.deleteDraft(draftId);
    onBack();
  });

  return <ScrollArea className="flex-1">
    <form onSubmit={save} onChange={changed} className="mx-auto w-full max-w-xl space-y-4 p-4">
      <div className="flex items-center gap-1">
        <Button type="button" size="icon-xs" variant="ghost" aria-label="Back to reviews" onClick={onBack}><ArrowLeft aria-hidden="true" /></Button>
        <h2 className="text-xl font-semibold tracking-tight">{review ? "Edit review" : "New review"}</h2>
      </div>
      <div className="flex flex-col items-center gap-1 rounded-2xl border border-border bg-gradient-to-br from-accent/10 via-card to-card p-4">
        <div className="flex gap-1" role="radiogroup" aria-label="Stars">
          {[1, 2, 3, 4, 5].map((count) => <button key={count} type="button" role="radio" aria-checked={Number(rating) === count} aria-label={`${count} of 5 stars`}
            onClick={() => setRating(String(count))} className="grid size-11 place-items-center rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <Star aria-hidden="true" className={`size-8 transition-transform hover:scale-110 ${Number(rating) >= count ? "fill-accent text-accent" : "text-muted-foreground/30"}`} />
          </button>)}
        </div>
        <p className="text-xs text-muted-foreground">{["Tap a star to rate", "Poor", "Fair", "Good", "Great", "Excellent"][Number(rating) || 0]}</p>
      </div>
      {!review ? <div className="space-y-1">
        <Input aria-label="Find the page" placeholder="Find the page (company, person, product…) — or just name it below" maxLength={200}
          value={pageSearch} onChange={(change) => setPageSearch(change.target.value)} />
        {pageId ? <p className="text-xs text-muted-foreground">Writing on the existing page. <button type="button" className="underline underline-offset-2" onClick={() => setPageId(null)}>Start a new page instead</button></p> : null}
        {pageResults?.length ? <ul className="space-y-1 rounded-lg border border-border p-2">
          {pageResults.map((page) => <li key={page.id}>
            <button type="button" onClick={() => pickPage(page)} className="block w-full truncate rounded px-1 py-0.5 text-left text-xs outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring">
              <span className="capitalize text-muted-foreground">{page.type}</span> · {page.name}{page.location ? ` · ${page.location}` : ""} · {page.reviewCount === 1 ? "1 review" : `${page.reviewCount} reviews`}
            </button>
          </li>)}
        </ul> : null}
      </div> : null}
      <div className="space-y-2 rounded-2xl border border-border bg-card p-3">
        <div>
          <Input aria-label="Kind" list="review-kind-options" placeholder="Kind (e.g. crypto)" maxLength={30} required
            value={kind} onChange={(change) => { setKind(change.target.value); setKindTouched(true); retargetDims(change.target.value); setSuggestion(null); }} />
          <datalist id="review-kind-options">
            {kindOptions.map((option) => <option key={option} value={option} />)}
          </datalist>
        </div>
      {!kindOk && kind ? <p role="alert" className="text-xs text-destructive">Kinds are 1 to 30 lowercase letters, numbers and dashes.</p> : null}
      {suggestion ? <button type="button" className="text-left text-xs text-muted-foreground underline underline-offset-2"
        onClick={() => { setKind(suggestion.kind); setKindTouched(true); retargetDims(suggestion.kind); setSuggestion(null); }}>
        Similar {suggestion.itemName} is reviewed as `{suggestion.kind}` — use it?</button> : null}
      <Input aria-label="Name of the thing" placeholder="What you are reviewing" maxLength={120} required autoFocus value={name}
        onChange={(change) => { setName(change.target.value); if (!change.target.value.trim()) setSuggestion(null); }} />
      <Input aria-label="Place" placeholder="City or area (optional)" maxLength={120} value={place} onChange={(change) => setPlace(change.target.value)} />
      </div>
      <Input aria-label="Headline" placeholder="Headline" maxLength={120} required value={title} onChange={(change) => setTitle(change.target.value)} />
      <Textarea aria-label="Review" placeholder="How was it?" maxLength={4000} rows={5} required value={body} onChange={(change) => setBody(change.target.value)} />
      <Textarea aria-label="Good points" placeholder="Good points, one a line (optional)" rows={2} value={pros} onChange={(change) => setPros(change.target.value)} />
      <Textarea aria-label="Bad points" placeholder="Bad points, one a line (optional)" rows={2} value={cons} onChange={(change) => setCons(change.target.value)} />
      <div className="space-y-1">
        <Label>Your relationship (optional)</Label>
        <div className="grid grid-cols-2 gap-2">
          <select aria-label="Relationship" className={SELECT} value={relationship} onChange={(change) => setRelationship(change.target.value)}>
            <option value="">Relationship</option>
            {templateRels.map((option) => <option key={option} value={option}>{option}</option>)}
          </select>
          <select aria-label="First-hand experience" className={SELECT}
            value={firstHand === null ? "" : firstHand ? "yes" : "no"}
            onChange={(change) => setFirstHand(change.target.value === "" ? null : change.target.value === "yes")}>
            <option value="">First-hand?</option>
            <option value="yes">Yes, myself</option>
            <option value="no">Not directly</option>
          </select>
        </div>
        <Input aria-label="Duration" placeholder="How long? (e.g. 2 years, 3 visits)" maxLength={120} value={duration} onChange={(change) => setDuration(change.target.value)} />
      </div>
      <div className="space-y-1">
        <Label>Recommend it? (optional)</Label>
        <div className="flex gap-1" role="radiogroup" aria-label="Recommendation">
          {[["", "Skip"], ["recommend", "Yes"], ["neutral", "Meh"], ["not_recommend", "No"]].map(([value, label]) => (
            <Button key={value} type="button" size="xs" variant={recommendation === value ? "accent" : "outline"} onClick={() => setRecommendation(value)}>{label}</Button>
          ))}
        </div>
      </div>
      <div className="space-y-1">
        <Label>Scores (optional)</Label>
        {dims.map((entry, at) => (
          <div key={entry.id} className="flex items-center gap-1">
            <span className="w-24 shrink-0 truncate text-xs capitalize text-muted-foreground">{entry.id}</span>
            <div className="flex gap-0.5" role="radiogroup" aria-label={`${entry.id} score`}>
              {[1, 2, 3, 4, 5].map((score) => (
                <button key={score} type="button" aria-label={`${entry.id} ${score} of 5`} aria-pressed={entry.score === score}
                  onClick={() => { setDims(dims.map((other, otherAt) => otherAt === at ? { ...other, score: other.score === score ? 0 : score } : other)); }}
                  className={`grid size-7 place-items-center rounded-md text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring ${entry.score >= score ? "text-accent" : "text-muted-foreground/40 hover:text-muted-foreground"}`}>
                  ★
                </button>
              ))}
            </div>
            <Input aria-label={`${entry.id} note`} placeholder="Note" maxLength={160} className="h-7 text-xs"
              value={entry.note} onChange={(change) => { setDims(dims.map((other, otherAt) => otherAt === at ? { ...other, note: change.target.value } : other)); }} />
          </div>
        ))}
        <Input aria-label="Experience date" type="date" value={experienceDate} max="9999-12-31" onChange={(change) => setExperienceDate(change.target.value)} />
      </div>
      <div className="space-y-1">
        <Label htmlFor="review-price">Price paid (optional)</Label>
        <div className="grid grid-cols-[1fr_6rem] gap-2">
          <Input id="review-price" type="number" min={0.01} step={0.01} value={amount} onChange={(change) => setAmount(change.target.value)} />
          <Input aria-label="Currency" maxLength={3} value={currency} onChange={(change) => setCurrency(change.target.value.toUpperCase())} />
        </div>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" className="accent-accent" checked={anonymous} onChange={(change) => setAnonymous(change.target.checked)} />
        Hide my name
      </label>
      {problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : null}
      {autosaveProblem ? <p className="text-xs text-muted-foreground">{autosaveProblem}</p> : null}
      <div className="flex items-center gap-2">
        <Button type="submit" size="sm" variant="accent" disabled={busy || !ready}>{busy ? "Saving…" : review ? "Save" : "Post"}</Button>
        {!review ? <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={discard}>{draftId ? "Delete draft" : "Discard"}</Button> : null}
      </div>
      {review ? null : savedAt
        ? <p className="text-xs text-muted-foreground">Draft saved {new Date(savedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}. Private until you post.</p>
        : <p className="text-xs text-muted-foreground">Autosaves as a private draft. Every member can read it as soon as it is posted.</p>}
    </form>
  </ScrollArea>;
}
