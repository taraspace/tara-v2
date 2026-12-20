import { createTaraApps } from "@tara/sdk";

import { authorization } from "@/lib/core";

/** Markets is a core app (`crates/markets`): the screen runs its actions and listens to its stream. */
const token = () => authorization().then(({ authorization }) => authorization.slice("Bearer ".length));
const apps = createTaraApps({ baseUrl: "", token });


export type Coin = {
  id: string; symbol: string; name: string; image: string | null; rank: number | null;
  price: number | null; change24h: number | null; change7d: number | null;
  marketCap: number | null; volume24h: number | null; spark?: [number, number][];
};
export type Found = { id: string; symbol: string; name: string; rank: number | null; image: string | null };
export type Summary = { first: number; last: number; high: number; low: number; changePercent: number | null; fromHighPercent: number | null; volatilityPercent: number; rsi14: number | null; sma20: number | null } | null;
export type Chart = { id: string; days: number; points: [number, number][]; summary: Summary };
export type CoinPage = Coin & { high24h: number | null; low24h: number | null; ath: number | null; athChangePercent: number | null; change30d: number | null; circulatingSupply: number | null; maxSupply: number | null; categories: string[]; description: string; homepage: string | null };
export type Candle = [number, number, number, number, number];
export type Line = [number, number | null][];
export type Indicators = {
  id: string; days: number; price: number;
  latest: Record<"sma20" | "sma50" | "sma200" | "ema12" | "ema26" | "rsi14" | "macd" | "macdSignal" | "macdHistogram" | "bollingerUpper" | "bollingerMiddle" | "bollingerLower", number | null>;
  readings: string[];
  series: Record<"sma20" | "sma50" | "ema12" | "ema26" | "rsi14" | "macd" | "macdSignal" | "macdHistogram" | "bollingerUpper" | "bollingerLower", Line>;
};
export type Status = { source: "shared" | "public"; plan: string | null; ok: boolean; problem: string | null; live: boolean };
export type Tick = { id: string; price: number; change24h: number | null; at: number };

const run = async <T>(action: string, input: Record<string, unknown> = {}, yes = false) => (await apps.run("markets", action, input, yes ? { yes: true } : undefined)).result as T;

export const marketsClient = {
  watchlist: () => run<{ coins: Coin[]; following: string[] }>("watchlist"),
  top: (limit = 20) => run<{ coins: Coin[] }>("top", { limit }),
  trending: () => run<{ coins: (Found & { price: number | null; change24h: number | null })[] }>("trending"),
  search: (query: string) => run<{ coins: Found[] }>("search", { query }),
  prices: (coins: string[]) => run<{ coins: Coin[] }>("price", { coins }),
  chart: (coin: string, days: number) => run<Chart>("chart", { coin, days }),
  ohlc: (coin: string, days: number) => run<{ id: string; candles: Candle[] }>("ohlc", { coin, days }),
  indicators: (coin: string, days = 365) => run<Indicators>("indicators", { coin, days }),
  coin: (coin: string) => run<CoinPage>("coin", { coin }),
  watch: (coin: string, on: boolean) => run<{ id: string; following: boolean }>("watch", { coin, on }),
  status: () => run<Status>("status"),
};

/** Live prices for some coins: a snapshot, then a tick whenever one moves. Returns a function that stops it. */
export function listen(coins: string[], onSnapshot: (coins: Coin[]) => void, onTick: (tick: Tick) => void, onError: (message: string) => void) {
  const stop = new AbortController();
  void (async () => {
    try {
      const response = await fetch(`/v1/markets/stream?coins=${encodeURIComponent(coins.join(","))}`, { headers: await authorization(), signal: stop.signal });
      if (!response.ok || !response.body) throw new Error("Live prices are not available right now.");
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += value;
        let end: number;
        while ((end = buffer.indexOf("\n\n")) >= 0) {
          const block = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          const name = /^event: ?(.*)$/m.exec(block)?.[1];
          const data = block.split("\n").filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trim()).join("");
          if (!data) continue;
          const parsed = JSON.parse(data);
          if (name === "snapshot") onSnapshot((parsed as { coins: Coin[] }).coins);
          else if (name === "tick") onTick(parsed as Tick);
        }
      }
    } catch (failure) {
      if (!stop.signal.aborted) onError(failure instanceof Error ? failure.message : "Live prices stopped.");
    }
  })();
  return () => stop.abort();
}

/** Tara's tools after which an open list is out of date. */
export const changesMarkets = (tool: string) => tool === "market_watch";
