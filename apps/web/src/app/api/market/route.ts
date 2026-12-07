import { PublicKey } from "@solana/web3.js";
import { NextResponse } from "next/server";

import {
  type Holder,
  type MarketTake,
  type MarketTrade,
  marketHolders,
  marketTradesAndTakes,
  predictionActivity,
  type PredictionHolder,
  type PredictionTrade,
} from "@/lib/market-activity";

export const dynamic = "force-dynamic";

/** Response of `GET /api/market?id=<perp market id>`. */
export interface MarketActivity {
  holders: Holder[];
  trades: MarketTrade[];
  takes: MarketTake[];
  updatedAt: number;
}

/** Response of `GET /api/market?pm=<pm-AMM market address>`. */
export interface PredictionActivity {
  holders: PredictionHolder[];
  trades: PredictionTrade[];
  takes: MarketTake[];
  updatedAt: number;
}

const MARKET_IDS = new Set([0, 1, 2]);
const MAX_PREDICTION_CACHE = 200;
const predictionCache = new Map<string, { at: number; value: PredictionActivity }>();
const predictionInflight = new Map<string, Promise<PredictionActivity | null>>();

/** A pm-AMM market's holders, trades, and Memo takes, with 10 s cache; 404 when not a market. */
async function prediction(pm: string): Promise<Response> {
  let key: PublicKey;
  try {
    key = new PublicKey(pm);
  } catch {
    return NextResponse.json({ error: "bad market address" }, { status: 400 });
  }
  const canonical = key.toBase58();
  const hit = predictionCache.get(canonical);
  if (hit && Date.now() - hit.at < TTL_MS) return NextResponse.json(hit.value, { headers: { "cache-control": "no-store" } });
  let p = predictionInflight.get(canonical);
  if (!p) {
    p = predictionActivity(key)
      .then((read) => (read ? { ...read, updatedAt: Date.now() } : null))
      .catch(() => null)
      .finally(() => predictionInflight.delete(canonical));
    predictionInflight.set(canonical, p);
  }
  const value = await p;
  if (!value) {
    return hit
      ? NextResponse.json(hit.value, { headers: { "cache-control": "no-store" } })
      : NextResponse.json({ error: "not a pm-AMM market" }, { status: 404 });
  }
  if (predictionCache.size >= MAX_PREDICTION_CACHE) predictionCache.delete(predictionCache.keys().next().value!);
  predictionCache.set(canonical, { at: Date.now(), value });
  return NextResponse.json(value, { headers: { "cache-control": "no-store" } });
}
const TTL_MS = 10_000;
const cache = new Map<number, { at: number; value: MarketActivity }>();
const inflight = new Map<number, Promise<MarketActivity>>();

async function load(id: number): Promise<MarketActivity> {
  const holders = await marketHolders(id);
  const { trades, takes } = await marketTradesAndTakes(id, holders).catch(() => ({ trades: [], takes: [] }));
  return { holders, trades, takes, updatedAt: Date.now() };
}

/**
 * GET /api/market?id=0|1|2 — the perp market's open positions (holders) and its last 20 trades,
 * read from chain. Fixed ids only; one shared 10 s cache, and concurrent callers share one read.
 * GET /api/market?pm=<address> — the same for a pm-AMM prediction market (YES / NO holders and
 * buys / sells), 10 s cache per market, at most 200 markets cached.
 */
export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  const pm = params.get("pm");
  if (pm) return prediction(pm);
  const rawId = params.get("id");
  const id = rawId === null || rawId === "" ? NaN : Number(rawId);
  if (!MARKET_IDS.has(id)) return NextResponse.json({ error: "unknown market" }, { status: 400 });
  const hit = cache.get(id);
  if (hit && Date.now() - hit.at < TTL_MS) return NextResponse.json(hit.value, { headers: { "cache-control": "no-store" } });
  try {
    let p = inflight.get(id);
    if (!p) {
      p = load(id).finally(() => inflight.delete(id));
      inflight.set(id, p);
    }
    const value = await p;
    cache.set(id, { at: Date.now(), value });
    return NextResponse.json(value, { headers: { "cache-control": "no-store" } });
  } catch (err) {
    if (hit) return NextResponse.json(hit.value, { headers: { "cache-control": "no-store" } });
    return NextResponse.json({ error: err instanceof Error ? err.message : "read failed" }, { status: 502 });
  }
}
