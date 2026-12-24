"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";

import { AppBar } from "@/components/panel/app-bar";
import { useAct } from "@/components/panel/use-act";
import { Button } from "@tara/ui/ui/button";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { errorText } from "@/lib/api";
import { BOARDS, leaderboardClient, PERIODS, type Board, type BoardId, type Entry, type PeriodId } from "@/lib/leaderboard/client";
import { cn } from "@/lib/utils";
import { usePanelStore } from "@/stores/panel-store";
import { useWorkspaceStore } from "@/stores/workspace-store";

/** The leaderboard in Orbit: three boards, three windows, and whether you are named on them. */
export function LeaderboardApp({ bar }: { bar: HTMLElement | null }) {
  const viewer = useWorkspaceStore((state) => state.viewer.status);
  const pathname = usePathname();

  if (viewer === "loading") return <p className="p-4 text-sm text-muted-foreground">Loading…</p>;
  if (viewer !== "user") return <p className="p-4 text-sm text-muted-foreground">
    <Link href={`/login?next=${encodeURIComponent(pathname)}`} className="text-foreground underline underline-offset-2">Sign in</Link> to see the leaderboard.
  </p>;
  return <Boards bar={bar} />;
}

function Boards({ bar }: { bar: HTMLElement | null }) {
  const changed = usePanelStore((state) => state.changed);
  const looking = usePanelStore((state) => state.active === "leaderboard");
  const [board, setBoard] = useState<BoardId>("overall");
  const [period, setPeriod] = useState<PeriodId>("week");
  const [again, setAgain] = useState(0);
  const [loaded, setLoaded] = useState<Board & { key: string }>();
  const [loadProblem, setLoadProblem] = useState<string | null>(null);
  const reload = () => setAgain((count) => count + 1);
  const { busy, problem, act } = useAct(reload);
  const key = `${board} ${period}`;

  useEffect(() => {
    if (!looking) return;
    let stale = false;
    leaderboardClient.read(board, period).then(
      (found) => { if (!stale) { setLoaded({ ...found, key: `${board} ${period}` }); setLoadProblem(null); } },
      (failure) => { if (!stale) { setLoaded(undefined); setLoadProblem(errorText(failure)); } },
    );
    return () => { stale = true; };
  }, [board, period, looking, changed, again]);

  const info = BOARDS.find((item) => item.id === board)!;
  // Another board's rows are never shown under this one's name.
  const current = loaded?.key === key ? loaded : undefined;

  return <ScrollArea className="flex-1">
    <AppBar slot={bar} menu={[{ label: "Refresh", icon: RefreshCw, onSelect: reload }]} />
    <div className="mx-auto w-full max-w-md space-y-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div role="group" aria-label="Board" className="flex gap-1">
          {BOARDS.map((item) => <Button key={item.id} type="button" size="xs" variant={item.id === board ? "secondary" : "ghost"} aria-pressed={item.id === board} onClick={() => setBoard(item.id)}>{item.label}</Button>)}
        </div>
        <select aria-label="Time" value={period} onChange={(change) => setPeriod(change.target.value as PeriodId)} className="h-7 pointer-coarse:min-h-10 rounded-lg border border-input bg-background px-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring">
          {PERIODS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select>
      </div>
      <p className="text-xs text-muted-foreground">{info.about}</p>
      {loadProblem ? <p role="alert" className="text-sm text-destructive">{loadProblem}</p> : null}
      {!current && !loadProblem ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
      {current && !current.entries.length ? <p className="text-sm text-muted-foreground">Nobody is on this board yet.</p> : null}
      {current?.entries.length ? <ol className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
        {current.entries.map((entry, index) => <Row key={index} entry={entry} unit={info.unit} />)}
        {current.me ? <><li aria-hidden="true" className="px-3 py-1 text-center text-muted-foreground">…</li><Row entry={current.me} unit={info.unit} /></> : null}
      </ol> : null}
      {current ? <>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="accent-accent" checked={current.shown} disabled={busy} onChange={(change) => { const shown = change.target.checked; void act(() => leaderboardClient.showName(shown)); }} />
          Show my name and picture
        </label>
        {problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : null}
        {current.total ? <p className="text-xs text-muted-foreground">{current.total === 1 ? "1 person" : `${current.total} people`} on this board.</p> : null}
      </> : null}
    </div>
  </ScrollArea>;
}

function Row({ entry, unit }: { entry: Entry; unit: string }) {
  return <li className={cn("flex items-center gap-3 px-3 py-2 text-sm", entry.me && "bg-muted/60")}>
    <span className="w-6 shrink-0 text-center tabular-nums text-muted-foreground" aria-label={`Rank ${entry.rank}`}>{entry.rank}</span>
    <span className="min-w-0 flex-1 truncate">
      <span className="font-medium">{entry.name}</span>
      {entry.handle ? <span className="text-muted-foreground"> @{entry.handle}</span> : null}
      {entry.me ? <span className="text-muted-foreground"> (you)</span> : null}
    </span>
    <span className="shrink-0 tabular-nums"><span className="font-semibold">{entry.value.toLocaleString()}</span> <span className="text-xs text-muted-foreground">{unit}</span></span>
  </li>;
}
