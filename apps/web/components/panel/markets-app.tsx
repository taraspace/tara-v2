"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { RefreshCw, Search, Star } from "lucide-react";

import { AppBar } from "@/components/panel/app-bar";
import { Button } from "@tara/ui/ui/button";
import { Input } from "@tara/ui/ui/input";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { errorText } from "@/lib/api";
import { Bars, Plot } from "@/components/panel/markets-charts";
import { listen, marketsClient, type Candle, type Chart, type Coin, type CoinPage, type Found, type Indicators, type Tick } from "@/lib/markets/client";
import { cn } from "@/lib/utils";
import { usePanelStore } from "@/stores/panel-store";
import { useWorkspaceStore } from "@/stores/workspace-store";

type View = "watch" | "explore";
const DAYS = [1, 7, 30, 90, 365] as const;

const money = (value: number | null | undefined) => {
  if (value == null) return "–";
  const digits = value >= 1000 ? 0 : value >= 1 ? 2 : value >= 0.01 ? 4 : 8;
  return value.toLocaleString(undefined, { style: "currency", currency: "USD", maximumFractionDigits: digits });
};
const big = (value: number | null | undefined) => (value == null ? "–" : new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 2 }).format(value));
const percent = (value: number | null | undefined) => (value == null ? "–" : `${value >= 0 ? "+" : ""}${value.toFixed(2)}%`);
const tone = (value: number | null | undefined) => (value == null ? "text-muted-foreground" : value >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-red-600 dark:text-red-400");

/** Markets in Orbit: coins you follow, what is moving, a chart and the numbers Tara reads too. Prices come from CoinGecko through the core. */
export function MarketsApp({ bar }: { bar: HTMLElement | null }) {
  const viewer = useWorkspaceStore((state) => state.viewer.status);
  const pathname = usePathname();
  if (viewer === "loading") return <p className="p-4 text-sm text-muted-foreground">Loading…</p>;
  if (viewer !== "user") return <p className="p-4 text-sm text-muted-foreground">
    <Link href={`/login?next=${encodeURIComponent(pathname)}`} className="text-foreground underline underline-offset-2">Sign in</Link> to follow coins.
  </p>;
  return <Markets bar={bar} />;
}

function Markets({ bar }: { bar: HTMLElement | null }) {
  const changed = usePanelStore((state) => state.changed);
  const looking = usePanelStore((state) => state.active === "markets");
  const [view, setView] = useState<View>("watch");
  const [coin, setCoin] = useState<string | null>(null);
  const [following, setFollowing] = useState<string[]>([]);
  const [watched, setWatched] = useState<Coin[]>();
  const [again, setAgain] = useState(0);
  const [problem, setProblem] = useState<string | null>(null);
  const reload = () => setAgain((count) => count + 1);

  useEffect(() => {
    if (!looking) return;
    let stale = false;
    marketsClient.watchlist().then(
      (found) => { if (!stale) { setWatched(found.coins); setFollowing(found.following); setProblem(null); } },
      (failure) => { if (!stale) setProblem(errorText(failure)); },
    );
    return () => { stale = true; };
  }, [looking, changed, again]);

  const follow = async (id: string, on: boolean) => {
    setFollowing((list) => (on ? [...new Set([...list, id])] : list.filter((item) => item !== id)));
    try { await marketsClient.watch(id, on); reload(); } catch (failure) { setProblem(errorText(failure)); reload(); }
  };

  return <ScrollArea className="flex-1">
    <AppBar
      slot={bar}
      crumbs={coin ? [{ label: "Markets", onSelect: () => setCoin(null) }, { label: coin }] : undefined}
      views={coin ? undefined : { value: view, onChange: setView, options: [["watch", "Following"], ["explore", "Explore"]] as const }}
      menu={[{ label: "Refresh", icon: RefreshCw, onSelect: reload }]}
    />
    <div className="mx-auto w-full max-w-md space-y-3 p-4">
      {problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : null}
      {coin ? <CoinView id={coin} following={following.includes(coin)} onFollow={(on) => void follow(coin, on)} />
        : view === "watch" ? <Watching coins={watched} onOpen={setCoin} onExplore={() => setView("explore")} />
        : <Explore following={following} onOpen={setCoin} onFollow={(id, on) => void follow(id, on)} />}
    </div>
  </ScrollArea>;
}

/** Prices for these coins, kept live while the screen is open: a pushed price replaces the loaded one. */
function useLive(ids: string[], start: Coin[] | undefined) {
  const [pushed, setPushed] = useState<Record<string, Tick>>({});
  const [live, setLive] = useState(false);
  const key = ids.join(",");
  useEffect(() => {
    if (!key) return;
    return listen(
      key.split(","),
      () => setLive(true),
      (tick: Tick) => setPushed((all) => ({ ...all, [tick.id]: tick })),
      () => setLive(false),
    );
  }, [key]);
  const coins = start?.map((coin) => (pushed[coin.id] ? { ...coin, price: pushed[coin.id].price, change24h: pushed[coin.id].change24h ?? coin.change24h } : coin));
  return { coins, live };
}

function Watching({ coins, onOpen, onExplore }: { coins: Coin[] | undefined; onOpen: (id: string) => void; onExplore: () => void }) {
  const ids = useMemo(() => (coins ?? []).map((coin) => coin.id), [coins]);
  const { coins: shown, live } = useLive(ids, coins);
  if (!coins) return <p className="text-sm text-muted-foreground">Loading…</p>;
  if (!coins.length) return <div className="space-y-2 text-sm text-muted-foreground">
    <p>You are not following any coin yet.</p>
    <Button type="button" size="sm" variant="secondary" onClick={onExplore}>Find coins</Button>
    <p>You can also tell Tara: “follow SOL/USDT and tell me how it moved this week”.</p>
  </div>;
  return <>
    <CoinList coins={shown ?? coins} onOpen={onOpen} />
    <p className="text-xs text-muted-foreground">{live ? "Live prices." : "Prices refresh every few seconds."} Data from CoinGecko. Not advice.</p>
  </>;
}

function CoinList({ coins, onOpen, following, onFollow }: { coins: Coin[]; onOpen: (id: string) => void; following?: string[]; onFollow?: (id: string, on: boolean) => void }) {
  return <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
    {coins.map((coin) => <li key={coin.id} className="flex items-center gap-1 pr-2">
      <button type="button" onClick={() => onOpen(coin.id)} className="flex min-h-11 min-w-0 flex-1 items-center gap-3 px-3 py-2 text-left text-sm hover:bg-muted/60">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {coin.image ? <img src={coin.image} alt="" width={24} height={24} className="size-6 shrink-0 rounded-full" /> : <span className="size-6 shrink-0 rounded-full bg-muted" />}
        <span className="min-w-0 flex-1 truncate"><span className="font-medium">{coin.name}</span> <span className="text-xs uppercase text-muted-foreground">{coin.symbol}</span></span>
        <Spark points={coin.spark} up={(coin.change7d ?? coin.change24h ?? 0) >= 0} />
        <span className="shrink-0 text-right tabular-nums"><span className="block font-semibold">{money(coin.price)}</span><span className={cn("block text-xs", tone(coin.change24h))}>{percent(coin.change24h)}</span></span>
      </button>
      {onFollow ? <Button type="button" variant="ghost" size="icon-xs" aria-pressed={following?.includes(coin.id)} aria-label={following?.includes(coin.id) ? `Stop following ${coin.name}` : `Follow ${coin.name}`} onClick={() => onFollow(coin.id, !following?.includes(coin.id))}>
        <Star aria-hidden="true" className={following?.includes(coin.id) ? "fill-current" : ""} />
      </Button> : null}
    </li>)}
  </ul>;
}

function Spark({ points, up, wide }: { points?: [number, number][] | number[]; up: boolean; wide?: boolean }) {
  const values = (points ?? []).map((point) => (Array.isArray(point) ? point[1] : point));
  if (values.length < 2) return null;
  const low = Math.min(...values), high = Math.max(...values), span = high - low || 1;
  const w = wide ? 320 : 64, h = wide ? 120 : 24;
  const path = values.map((value, at) => `${at ? "L" : "M"}${((at / (values.length - 1)) * w).toFixed(1)},${(h - 2 - ((value - low) / span) * (h - 4)).toFixed(1)}`).join("");
  return <svg viewBox={`0 0 ${w} ${h}`} className={cn(wide ? "h-32 w-full" : "hidden h-6 w-16 shrink-0 @sm:block", up ? "text-emerald-600 dark:text-emerald-400" : "text-red-600 dark:text-red-400")} preserveAspectRatio="none" aria-hidden="true">
    <path d={path} fill="none" stroke="currentColor" strokeWidth={wide ? 2 : 1.5} vectorEffect="non-scaling-stroke" />
  </svg>;
}

function Explore({ following, onOpen, onFollow }: { following: string[]; onOpen: (id: string) => void; onFollow: (id: string, on: boolean) => void }) {
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<Found[]>();
  const [top, setTop] = useState<Coin[]>();
  const [trending, setTrending] = useState<Found[]>();
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    let stale = false;
    Promise.all([marketsClient.top(20), marketsClient.trending()]).then(
      ([largest, hot]) => { if (!stale) { setTop(largest.coins); setTrending(hot.coins); } },
      (failure) => { if (!stale) setProblem(errorText(failure)); },
    );
    return () => { stale = true; };
  }, []);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!query.trim()) return setFound(undefined);
    try { setFound((await marketsClient.search(query.trim())).coins); setProblem(null); } catch (failure) { setProblem(errorText(failure)); }
  };

  return <>
    <form onSubmit={submit} className="flex gap-2" role="search">
      <Input aria-label="Search coins" placeholder="Name, symbol or pair, like SOL/USDT" value={query} maxLength={60} onChange={(change) => { setQuery(change.target.value); if (!change.target.value) setFound(undefined); }} />
      <Button type="submit" size="icon" variant="secondary" aria-label="Search"><Search aria-hidden="true" /></Button>
    </form>
    {problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : null}
    {found ? (found.length ? <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
      {found.map((coin) => <li key={coin.id} className="flex items-center gap-1 pr-2">
        <button type="button" onClick={() => onOpen(coin.id)} className="flex min-h-11 min-w-0 flex-1 items-center gap-3 px-3 py-2 text-left text-sm hover:bg-muted/60">
          <span className="min-w-0 flex-1 truncate"><span className="font-medium">{coin.name}</span> <span className="text-xs uppercase text-muted-foreground">{coin.symbol}</span></span>
          {coin.rank ? <span className="text-xs text-muted-foreground">#{coin.rank}</span> : null}
        </button>
        <Button type="button" variant="ghost" size="icon-xs" aria-pressed={following.includes(coin.id)} aria-label={following.includes(coin.id) ? `Stop following ${coin.name}` : `Follow ${coin.name}`} onClick={() => onFollow(coin.id, !following.includes(coin.id))}>
          <Star aria-hidden="true" className={following.includes(coin.id) ? "fill-current" : ""} />
        </Button>
      </li>)}
    </ul> : <p className="text-sm text-muted-foreground">No coin matches that.</p>) : <>
      {trending?.length ? <section className="space-y-1.5"><h2 className="text-sm font-medium">Trending</h2>
        <div className="flex flex-wrap gap-1.5">{trending.slice(0, 8).map((coin) => <Button key={coin.id} type="button" size="xs" variant="secondary" onClick={() => onOpen(coin.id)}>{coin.name}</Button>)}</div>
      </section> : null}
      <section className="space-y-1.5"><h2 className="text-sm font-medium">Largest by market cap</h2>
        {top ? <CoinList coins={top} onOpen={onOpen} following={following} onFollow={onFollow} /> : !problem ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
      </section>
    </>}
  </>;
}

function CoinView({ id, following, onFollow }: { id: string; following: boolean; onFollow: (on: boolean) => void }) {
  const [days, setDays] = useState<number>(7);
  const [page, setPage] = useState<CoinPage>();
  const [chart, setChart] = useState<Chart & { key: string }>();
  const [style, setStyle] = useState<"line" | "candles">("line");
  const [candles, setCandles] = useState<{ key: string; list: Candle[] }>();
  const [problem, setProblem] = useState<string | null>(null);
  const [price, setPrice] = useState<number | null>(null);
  const [live, setLive] = useState(false);

  useEffect(() => {
    let stale = false;
    marketsClient.coin(id).then((found) => { if (!stale) setPage(found); }, (failure) => { if (!stale) setProblem(errorText(failure)); });
    return () => { stale = true; };
  }, [id]);
  useEffect(() => {
    let stale = false;
    marketsClient.chart(id, days).then((found) => { if (!stale) setChart({ ...found, key: `${id} ${days}` }); }, (failure) => { if (!stale) setProblem(errorText(failure)); });
    return () => { stale = true; };
  }, [id, days]);
  useEffect(() => {
    if (style !== "candles") return;
    let stale = false;
    const range = [1, 7, 14, 30, 90, 180, 365].find((item) => item >= days) ?? 365;
    marketsClient.ohlc(id, range).then((found) => { if (!stale) setCandles({ key: `${id} ${days}`, list: found.candles }); }, (failure) => { if (!stale) setProblem(errorText(failure)); });
    return () => { stale = true; };
  }, [id, days, style]);
  const watch = useCallback(() => listen([id], (rows) => { setPrice(rows[0]?.price ?? null); setLive(true); }, (tick) => setPrice(tick.price), () => setLive(false)), [id]);
  useEffect(() => watch(), [watch]);

  const current = chart?.key === `${id} ${days}` ? chart : undefined;
  const summary = current?.summary;
  return <>
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <p className="truncate text-base font-semibold">{page?.name ?? id} <span className="text-xs font-normal uppercase text-muted-foreground">{page?.symbol}</span></p>
        <p className="text-2xl font-semibold tabular-nums">{money(price ?? page?.price)}</p>
        <p className={cn("text-sm tabular-nums", tone(page?.change24h))}>{percent(page?.change24h)} <span className="text-xs text-muted-foreground">24h</span></p>
      </div>
      <Button type="button" size="sm" variant={following ? "secondary" : "outline"} aria-pressed={following} onClick={() => onFollow(!following)}><Star aria-hidden="true" className={following ? "fill-current" : ""} />{following ? "Following" : "Follow"}</Button>
    </div>
    {problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : null}
    <div role="group" aria-label="Time" className="flex gap-1">
      {DAYS.map((item) => <Button key={item} type="button" size="xs" variant={item === days ? "secondary" : "ghost"} aria-pressed={item === days} onClick={() => setDays(item)}>{item === 1 ? "1D" : item === 365 ? "1Y" : `${item}D`}</Button>)}
    </div>
    <div role="group" aria-label="Chart type" className="flex gap-1">
      {(["line", "candles"] as const).map((item) => <Button key={item} type="button" size="xs" variant={item === style ? "secondary" : "ghost"} aria-pressed={item === style} onClick={() => setStyle(item)}>{item === "line" ? "Line" : "Candles"}</Button>)}
    </div>
    {style === "candles" ? (candles?.key === `${id} ${days}` ? <Plot label={`${id} candles`} candles={candles.list} height={160} /> : !problem ? <p className="text-sm text-muted-foreground">Loading candles…</p> : null)
      : current ? <Spark wide points={current.points} up={(summary?.changePercent ?? 0) >= 0} /> : !problem ? <p className="text-sm text-muted-foreground">Loading chart…</p> : null}
    {summary ? <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
      <Stat label={`Change, ${days}D`} value={percent(summary.changePercent)} tone={tone(summary.changePercent)} />
      <Stat label="From the high" value={percent(summary.fromHighPercent)} />
      <Stat label="High" value={money(summary.high)} />
      <Stat label="Low" value={money(summary.low)} />
      <Stat label="Volatility" value={`${summary.volatilityPercent.toFixed(2)}%`} />
      <Stat label="RSI (14)" value={summary.rsi14 == null ? "–" : summary.rsi14.toFixed(0)} />
    </dl> : null}
    {page ? <dl className="grid grid-cols-2 gap-x-4 gap-y-2 border-t border-border pt-3 text-sm">
      <Stat label="Rank" value={page.rank ? `#${page.rank}` : "–"} />
      <Stat label="Market cap" value={big(page.marketCap)} />
      <Stat label="Volume 24h" value={big(page.volume24h)} />
      <Stat label="All-time high" value={money(page.ath)} />
      <Stat label="7d" value={percent(page.change7d)} tone={tone(page.change7d)} />
      <Stat label="30d" value={percent(page.change30d)} tone={tone(page.change30d)} />
    </dl> : null}
    <IndicatorPanel id={id} />
    {page?.description ? <p className="text-xs text-muted-foreground">{page.description.replace(/<[^>]+>/g, "")}</p> : null}
    <p className="text-xs text-muted-foreground">{live ? "Live. " : ""}Data from CoinGecko. Indicators describe the past and are not advice. Ask Tara about this coin to go deeper.</p>
  </>;
}

function Stat({ label, value, tone: color }: { label: string; value: string; tone?: string }) {
  return <div><dt className="text-xs text-muted-foreground">{label}</dt><dd className={cn("font-medium tabular-nums", color)}>{value}</dd></div>;
}

const NUMBER = (value: number | null | undefined, digits = 2) => (value == null ? "–" : value.toLocaleString(undefined, { maximumFractionDigits: digits }));

/** RSI, MACD, averages and Bollinger bands from daily closes: the same numbers Tara reads with `market_indicators`. */
function IndicatorPanel({ id }: { id: string }) {
  const [loaded, setLoaded] = useState<{ id: string; found: Indicators }>();
  const [problem, setProblem] = useState<string | null>(null);
  const [over, setOver] = useState({ sma20: true, sma50: false, bands: true });
  useEffect(() => {
    let stale = false;
    marketsClient.indicators(id, 365).then((result) => { if (!stale) setLoaded({ id, found: result }); }, (failure) => { if (!stale) setProblem(errorText(failure)); });
    return () => { stale = true; };
  }, [id]);
  if (problem) return <p className="text-xs text-muted-foreground">Indicators are not available: {problem}</p>;
  const found = loaded?.id === id ? loaded.found : undefined;
  if (!found) return <p className="text-sm text-muted-foreground">Working out indicators…</p>;
  const { latest, series } = found;
  return <section className="space-y-3 border-t border-border pt-3">
    <h2 className="text-sm font-medium">Indicators <span className="text-xs font-normal text-muted-foreground">daily closes, last 120 days</span></h2>
    <div role="group" aria-label="Overlays" className="flex flex-wrap gap-1">
      {([["sma20", "SMA 20"], ["sma50", "SMA 50"], ["bands", "Bollinger"]] as const).map(([key, label]) => <Button key={key} type="button" size="xs" variant={over[key] ? "secondary" : "ghost"} aria-pressed={over[key]} onClick={() => setOver((now) => ({ ...now, [key]: !now[key] }))}>{label}</Button>)}
    </div>
    <Plot label="Price with averages and bands" height={150}
      lines={[
        ...(over.sma20 ? [{ points: series.sma20, className: "text-sky-600 dark:text-sky-400" }] : []),
        ...(over.sma50 ? [{ points: series.sma50, className: "text-amber-600 dark:text-amber-400" }] : []),
        ...(over.bands ? [{ points: series.bollingerUpper, className: "text-muted-foreground", dashed: true }, { points: series.bollingerLower, className: "text-muted-foreground", dashed: true }] : []),
      ]}
      band={over.bands ? [series.bollingerUpper, series.bollingerLower] : undefined} />
    <div>
      <p className="text-xs text-muted-foreground">RSI (14): {NUMBER(latest.rsi14, 0)} · above 70 is read as overbought, below 30 as oversold</p>
      <Plot label="RSI" height={64} guides={[30, 70]} lines={[{ points: series.rsi14, className: "text-violet-600 dark:text-violet-400" }]} />
    </div>
    <div>
      <p className="text-xs text-muted-foreground">MACD {NUMBER(latest.macd, 4)} · signal {NUMBER(latest.macdSignal, 4)}</p>
      <Bars label="MACD histogram" points={series.macdHistogram} />
    </div>
    <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
      <Stat label="SMA 20 / 50" value={`${money(latest.sma20)} / ${money(latest.sma50)}`} />
      <Stat label="SMA 200" value={money(latest.sma200)} />
      <Stat label="EMA 12 / 26" value={`${money(latest.ema12)} / ${money(latest.ema26)}`} />
      <Stat label="Bands" value={`${money(latest.bollingerLower)} – ${money(latest.bollingerUpper)}`} />
    </dl>
    <ul className="list-disc space-y-0.5 pl-4 text-xs text-muted-foreground">{found.readings.map((line) => <li key={line}>{line}</li>)}</ul>
    <p className="text-xs text-muted-foreground">These describe the past and are not a forecast or advice.</p>
  </section>;
}
