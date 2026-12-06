import { evaluatePythRawPrice, fetchPythRawPrices, PYTH_FEED_IDS, type PythRawPrice } from "@flick/sdk";

import type { FeedCard, FeedResponse, MarketSymbol, PerpCard, PredictionCard } from "@/lib/feed-types";
import { FEED_IDS, PERP_MARKETS } from "@/lib/markets";
import { hermesOptions } from "@/lib/server-env";

export const dynamic = "force-dynamic";

const HOUR = 3600;
const DAY = 24 * HOUR;
const SPARKLINE_POINTS = 25;

// MOCK: sentiment is seeded until trades exist. Real source for perps: `flick_perps` `Market`
// `long_oi` / `short_oi`; for predictions: the pm-AMM `Market` YES/NO reserves.
const MOCK_PERP_SENTIMENT_LONG_PCT: Record<MarketSymbol, number> = { SOL: 68, BTC: 54, ETH: 47 };

// MOCK: prediction markets. Real source: for each pm-AMM market Flick registers, the
// `flick_resolver` `ResolverConfig` (strike_price, expiry_ts) and the pm-AMM `Market` reserves
// (probability; swap history for the sparkline). None exist until `flick_resolver` is deployed,
// so these cards carry `marketPda: null` and the trading step will not trade them.
const MOCK_PREDICTIONS: readonly {
  symbol: MarketSymbol;
  strikeStepUsd: number;
  probYes: number;
  sentimentYesPct: number;
}[] = [
  { symbol: "SOL", strikeStepUsd: 5, probYes: 0.62, sentimentYesPct: 64 },
  { symbol: "BTC", strikeStepUsd: 1000, probYes: 0.41, sentimentYesPct: 45 },
  { symbol: "ETH", strikeStepUsd: 50, probYes: 0.55, sentimentYesPct: 58 },
];

/** Historical prices never change, so hourly points cache for a day; the rolling 24h base for a minute. */
const IMMUTABLE = { next: { revalidate: DAY } } as const;
const ONE_MINUTE = { next: { revalidate: 60 } } as const;

function usd(raw: PythRawPrice | undefined): number {
  // Gate on the price's own publish time: history is stale by definition, we only want the value.
  return raw ? evaluatePythRawPrice(raw, raw.publishTime).priceUsd : 0;
}

/** Next Friday 16:00 UTC that is still in the future. */
function nextFriday4pmUtc(nowSecs: number): number {
  const d = new Date(nowSecs * 1000);
  const daysAhead = (5 - d.getUTCDay() + 7) % 7;
  const target = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + daysAhead, 16) / 1000;
  return target > nowSecs ? target : target + 7 * DAY;
}

/** Deterministic walk ending at `end`, so a seeded sparkline is stable across requests. */
function seededWalk(seed: number, end: number, points: number): number[] {
  let s = seed;
  const rand = () => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return s / 2147483648 - 0.5;
  };
  const out = [end];
  for (let i = 1; i < points; i++) {
    const prev = out[0] ?? end;
    out.unshift(Math.min(0.95, Math.max(0.05, prev + rand() * 0.06)));
  }
  return out;
}

/**
 * The curated card list: one perp and one prediction per asset, interleaved. Perp history is
 * real Pyth data; live prices are not included because the client polls `/api/prices`.
 */
export async function GET(): Promise<Response> {
  try {
    const opts = hermesOptions();
    const now = Math.floor(Date.now() / 1000);
    const lastHour = now - (now % HOUR);
    const times = Array.from({ length: SPARKLINE_POINTS }, (_, i) => lastHour - (SPARKLINE_POINTS - 1 - i) * HOUR);

    const [history, open24h, latest] = await Promise.all([
      Promise.all(times.map((t) => fetchPythRawPrices(FEED_IDS, { ...opts, publishTime: t, init: IMMUTABLE }))),
      fetchPythRawPrices(FEED_IDS, { ...opts, publishTime: now - (now % 60) - DAY, init: ONE_MINUTE }),
      fetchPythRawPrices(FEED_IDS, { ...opts, init: ONE_MINUTE }),
    ]);

    const expiryTs = nextFriday4pmUtc(now);
    const cards: FeedCard[] = [];

    for (const { symbol, marketId } of PERP_MARKETS) {
      const feedId = PYTH_FEED_IDS[symbol];
      const perp: PerpCard = {
        kind: "perp",
        id: `perp-${symbol}`,
        symbol,
        feedId,
        marketId,
        sparkline: history.map((h) => usd(h[feedId])).filter((v) => v > 0),
        open24hUsd: usd(open24h[feedId]),
        sentimentPct: MOCK_PERP_SENTIMENT_LONG_PCT[symbol],
      };
      cards.push(perp);

      const mock = MOCK_PREDICTIONS.find((p) => p.symbol === symbol);
      if (mock) {
        const strike = Math.round(usd(latest[feedId]) / mock.strikeStepUsd) * mock.strikeStepUsd;
        const prediction: PredictionCard = {
          kind: "prediction",
          id: `prediction-${symbol}-${expiryTs}`,
          symbol,
          feedId,
          question: `will ${symbol} be above $${strike.toLocaleString("en-US")} by friday 4pm UTC?`,
          expiryTs,
          probYes: mock.probYes,
          sparkline: seededWalk(marketId + 7, mock.probYes, SPARKLINE_POINTS),
          sentimentPct: mock.sentimentYesPct,
          marketPda: null,
        };
        cards.push(prediction);
      }
    }

    const body: FeedResponse = { cards };
    return Response.json(body, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ error: "feed unavailable" }, { status: 502 });
  }
}
