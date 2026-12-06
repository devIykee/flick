import {
  createReadOnlyPmAmmClient,
  DEFAULT_FLICK_PERPS_PROGRAM_ID,
  DEVNET_USDC_MINT,
  getMarketPda,
  PM_AMM_PROGRAM_ID,
  PYTH_FEED_IDS,
} from "@flick/sdk";
import { PublicKey } from "@solana/web3.js";

import type { FeedCard, FeedResponse, PerpCard, PredictionCard } from "@/lib/feed-types";
import { PERP_MARKETS } from "@/lib/markets";
import { probYesFromReserves } from "@/lib/prediction-price";
import { fetchHistoricalUsd } from "@/lib/pyth-history";
import { getConnection } from "@/lib/solana";

export const dynamic = "force-dynamic";

const HOUR = 3600;
const DAY = 24 * HOUR;
const SPARKLINE_POINTS = 25;
const MAX_PREDICTIONS = 3;
const FEED_IDS: readonly string[] = Object.values(PYTH_FEED_IDS);

// MOCK: used only while a perp market has zero swipes; otherwise sentiment is the on-chain
// `long_count / (long_count + short_count)`. Prediction sentiment is fully seeded; real source:
// per-side swap counts from pm-AMM swap events.
const MOCK_PERP_SENTIMENT_LONG_PCT = { SOL: 68, BTC: 54, ETH: 47 } as const;
const MOCK_PREDICTION_SENTIMENT_YES_PCT = [64, 45, 58] as const;

const PERPS_PROGRAM = new PublicKey(
  process.env.NEXT_PUBLIC_FLICK_PERPS_PROGRAM_ID ?? DEFAULT_FLICK_PERPS_PROGRAM_ID.toBase58()
);
const PM_AMM_PROGRAM = new PublicKey(process.env.NEXT_PUBLIC_PM_AMM_PROGRAM_ID ?? PM_AMM_PROGRAM_ID.toBase58());
const USDC_MINT = new PublicKey(process.env.NEXT_PUBLIC_USDC_MINT ?? DEVNET_USDC_MINT.toBase58());

/**
 * Share of long swipes from a `flick_perps` `Market` account, or null before the first swipe.
 * Layout (programs/flick_perps `Market`): 8 discriminator, u16 id, borsh string symbol,
 * [u8;32] feed, 3×u16, 4×u64, i128, i64, then `long_count` and `short_count` (u64 LE).
 */
function longSwipePct(data: Buffer | undefined): number | null {
  if (!data || data.length < 14) return null;
  const offset = 8 + 2 + 4 + data.readUInt32LE(10) + 32 + 3 * 2 + 4 * 8 + 16 + 8;
  if (data.length < offset + 16) return null;
  const long = Number(data.readBigUInt64LE(offset));
  const short = Number(data.readBigUInt64LE(offset + 8));
  return long + short > 0 ? (long / (long + short)) * 100 : null;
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
    out.unshift(Math.min(0.95, Math.max(0.05, (out[0] ?? end) + rand() * 0.06)));
  }
  return out;
}

async function perpCards(now: number): Promise<PerpCard[]> {
  const lastHour = now - (now % HOUR);
  const times = Array.from({ length: SPARKLINE_POINTS }, (_, i) => lastHour - (SPARKLINE_POINTS - 1 - i) * HOUR);
  // Hourly points never change, so they cache for a day; the rolling 24h base for a minute.
  const [history, open24h, marketInfos] = await Promise.all([
    Promise.all(times.map((t) => fetchHistoricalUsd(FEED_IDS, t, DAY))),
    fetchHistoricalUsd(FEED_IDS, now - (now % 60) - DAY, 60),
    getConnection()
      .getMultipleAccountsInfo(PERP_MARKETS.map(({ marketId }) => getMarketPda(marketId, PERPS_PROGRAM)[0]))
      .catch(() => []),
  ]);

  return PERP_MARKETS.map(({ symbol, marketId }, i) => {
    const feedId = PYTH_FEED_IDS[symbol];
    return {
      kind: "perp",
      id: `perp-${symbol}`,
      symbol,
      marketId,
      sparkline: history.flatMap((h) => (h?.[feedId] === undefined ? [] : [h[feedId]])),
      open24hUsd: open24h?.[feedId] ?? null,
      sentimentPct: longSwipePct(marketInfos[i]?.data) ?? MOCK_PERP_SENTIMENT_LONG_PCT[symbol],
    };
  });
}

/** Index of the perp asset named in a market's question, or `PERP_MARKETS.length` if none. */
function symbolRank(name: string): number {
  const i = PERP_MARKETS.findIndex(({ symbol }) => new RegExp(`\\b${symbol}\\b`).test(name));
  return i === -1 ? PERP_MARKETS.length : i;
}

async function predictions(now: number): Promise<{ cards: PredictionCard[]; allFlickMarkets: string[] }> {
  const client = await createReadOnlyPmAmmClient(getConnection(), PM_AMM_PROGRAM, USDC_MINT);
  const markets = await client.fetchAllMarkets();
  const allFlickMarkets = markets.filter((m) => m.account.collateralMint.equals(USDC_MINT)).map((m) => m.publicKey.toBase58());

  // One market per perp asset, the deepest (largest L0), so every perp card gets its own
  // prediction. Markets with no liquidity cannot be priced or traded, so they never show.
  const best = new Map<number, { m: (typeof markets)[number]; name: string; probYes: number }>();
  for (const m of markets) {
    const a = m.account;
    if (a.resolved || Number(a.endTs.toString()) <= now || !a.collateralMint.equals(USDC_MINT)) continue;
    if (BigInt(a.lZero.toString()) === 0n) continue;
    const name = Buffer.from(a.name).toString("utf8").replace(/\0+$/, "").trim();
    const rank = symbolRank(name);
    const probYes = probYesFromReserves(a, now);
    if (rank >= PERP_MARKETS.length || !Number.isFinite(probYes)) continue;
    const current = best.get(rank);
    if (!current || BigInt(a.lZero.toString()) > BigInt(current.m.account.lZero.toString())) {
      best.set(rank, { m, name, probYes });
    }
  }

  const cards: PredictionCard[] = [...best.entries()]
    .sort(([a], [b]) => a - b)
    .slice(0, MAX_PREDICTIONS)
    .map(([, { m, name, probYes }], i) => ({
      kind: "prediction",
      id: `prediction-${m.publicKey.toBase58()}`,
      question: name,
      expiryTs: Number(m.account.endTs.toString()),
      probYes,
      marketPda: m.publicKey.toBase58(),
      // MOCK: shape is seeded; it ends at the real probability. Real source: YES price after
      // each pm-AMM swap over the last 24h (swap events or reserve snapshots).
      sparkline: seededWalk(i + 7, probYes, SPARKLINE_POINTS),
      sentimentPct: MOCK_PREDICTION_SENTIMENT_YES_PCT[i] ?? 50,
    }));
  return { cards, allFlickMarkets };
}

/**
 * The curated card list: perps for SOL/BTC/ETH interleaved with live Flick pm-AMM markets.
 * Live perp prices are not included; the client reads them from Pyth on-chain every second.
 */
export async function GET(): Promise<Response> {
  const now = Math.floor(Date.now() / 1000);
  const [perps, prediction] = await Promise.all([
    perpCards(now),
    // A pm-AMM read failure leaves a perps-only feed rather than no feed.
    predictions(now).catch(() => ({ cards: [] as PredictionCard[], allFlickMarkets: [] as string[] })),
  ]);

  const cards: FeedCard[] = [];
  for (let i = 0; i < Math.max(perps.length, prediction.cards.length); i++) {
    const perp = perps[i];
    const card = prediction.cards[i];
    if (perp) cards.push(perp);
    if (card) cards.push(card);
  }
  const body: FeedResponse = { cards, predictionMarkets: prediction.allFlickMarkets, updatedAt: Date.now() };
  return Response.json(body, { headers: { "Cache-Control": "no-store" } });
}
