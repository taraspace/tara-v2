"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { ExternalLink, MessageSquare, RefreshCw } from "lucide-react";

import { AppBar } from "@/components/panel/app-bar";
import { Input } from "@tara/ui/ui/input";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { errorText } from "@/lib/api";
import { nexteditorClient, type Course, type Playlist } from "@/lib/nexteditor/client";
import { usePanelStore } from "@/stores/panel-store";
import { useWorkspaceStore } from "@/stores/workspace-store";

/** NextEditor's courses in Orbit: look for what to study, then open a course or lesson on nexteditor.dev. */
export function NexteditorApp({ bar, onText }: { bar: HTMLElement | null; onText: (text: string) => void }) {
  const viewer = useWorkspaceStore((state) => state.viewer.status);
  const pathname = usePathname();

  if (viewer === "loading") return <p className="p-4 text-sm text-muted-foreground">Loading…</p>;
  if (viewer !== "user") return <p className="p-4 text-sm text-muted-foreground">
    <Link href={`/login?next=${encodeURIComponent(pathname)}`} className="text-foreground underline underline-offset-2">Sign in</Link> to look through NextEditor courses.
  </p>;
  return <Courses bar={bar} onText={onText} />;
}

function Courses({ bar, onText }: { bar: HTMLElement | null; onText: (text: string) => void }) {
  const looking = usePanelStore((state) => state.active === "nexteditor");
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<{ key: string; courses: Course[] }>();
  const [open, setOpen] = useState<string | null>(null);
  const [playlist, setPlaylist] = useState<Playlist>();
  const [problem, setProblem] = useState<string | null>(null);
  const [again, setAgain] = useState(0);
  const wanted = query.trim();

  useEffect(() => {
    if (!looking || open) return;
    let stale = false;
    const timer = setTimeout(() => {
      const ask = wanted.length >= 2 ? nexteditorClient.search(wanted) : nexteditorClient.browse(0);
      ask.then(
        (answer) => {
          if (stale) return;
          setFound({ key: wanted, courses: [...(answer.playlists ?? []), ...(answer.items ?? []), ...(answer.lessons ?? [])] });
          setProblem(null);
        },
        (failure) => { if (!stale) setProblem(errorText(failure)); },
      );
    }, 300);
    return () => { stale = true; clearTimeout(timer); };
  }, [looking, open, wanted, again]);

  useEffect(() => {
    if (!open) return;
    let stale = false;
    nexteditorClient.playlist(open).then(
      (answer) => { if (!stale) { setPlaylist(answer); setProblem(null); } },
      (failure) => { if (!stale) setProblem(errorText(failure)); },
    );
    return () => { stale = true; };
  }, [open, again]);

  const shown = open && playlist?.slug === open ? playlist : undefined;
  const current = found?.key === wanted ? found : undefined;
  const crumbs = open
    ? [{ label: "Courses", onSelect: () => setOpen(null) }, { label: shown?.title ?? "…" }]
    : [{ label: "Courses" }];
  const menu = [
    { label: "Refresh", icon: RefreshCw, onSelect: () => setAgain((count) => count + 1) },
    { label: "Ask Tara what to study", icon: MessageSquare, onSelect: () => onText(wanted ? `Find me NextEditor courses about ${wanted}.` : "Help me find a NextEditor course to study.") },
  ];

  return <ScrollArea className="flex-1">
    <AppBar slot={bar} crumbs={crumbs} menu={menu} />
    <div className="@container mx-auto w-full max-w-3xl space-y-3 p-4">
      {problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : null}
      {open ? (shown ? <>
        <Card course={shown} />
        <ul className="space-y-2">{shown.lessons.map((lesson) => <li key={lesson.slug}><Card course={lesson} compact /></li>)}</ul>
      </> : <p className="text-sm text-muted-foreground">Loading…</p>) : <>
        <Input aria-label="Search courses" placeholder="What do you want to study? e.g. Feynman, fintech, career" maxLength={100} value={query} onChange={(change) => setQuery(change.target.value)} />
        {!current && !problem ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
        {current && !current.courses.length ? <p className="text-sm text-muted-foreground">Nothing matches. Try one short word, or ask Tara.</p> : null}
        {current?.courses.length ? <ul className="grid grid-cols-1 gap-3 @sm:grid-cols-2">
          {current.courses.map((course) => <li key={`${course.kind}:${course.slug}`}><Card course={course} onOpen={course.kind === "course" ? () => setOpen(course.slug) : undefined} /></li>)}
        </ul> : null}
        <p className="text-xs text-muted-foreground">Courses and lessons are from nexteditor.dev and open there.</p>
      </>}
    </div>
  </ScrollArea>;
}

function Card({ course, onOpen, compact }: { course: Course; onOpen?: () => void; compact?: boolean }) {
  const meta = [course.kind === "course" ? `Course · ${course.lessonCount ?? 0} lessons` : `Lesson${course.position ? ` ${course.position}` : ""} · ${course.duration ?? ""}`, course.author].filter(Boolean).join(" · ");
  return <div className="flex min-h-10 flex-col overflow-hidden rounded-xl border border-border bg-card">
    {!compact && course.thumbnail ? <span className="block aspect-video w-full bg-muted">
      {/* eslint-disable-next-line @next/next/no-img-element -- NextEditor's own picture, linked and never copied */}
      <img src={course.thumbnail} alt="" loading="lazy" referrerPolicy="no-referrer" className="size-full object-cover" />
    </span> : null}
    <div className="space-y-1 p-3">
      <p className="text-sm font-medium">{course.title}</p>
      <p className="text-xs text-muted-foreground">{meta}</p>
      {!compact && course.description ? <p className="line-clamp-2 text-xs text-muted-foreground">{course.description}</p> : null}
      <div className="flex flex-wrap gap-2 pt-1">
        {onOpen ? <button type="button" onClick={onOpen} className="inline-flex min-h-10 items-center rounded-md px-2 text-xs underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-ring">See lessons</button> : null}
        <a href={course.url} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-10 items-center gap-1 rounded-md px-2 text-xs underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-ring">
          Open on NextEditor <ExternalLink className="size-3.5" aria-hidden="true" />
        </a>
      </div>
    </div>
  </div>;
}
