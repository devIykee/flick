import { NextResponse } from "next/server";

import { type Holder, type MarketTrade, marketHolders, marketTrades } from "@/lib/market-activity";

export const dynamic = "force-dynamic";

/** Response of `GET /api/market?id=<perp market id>`. */
export interface MarketActivity {
  holders: Holder[];
  trades: MarketTrade[];
  updatedAt: number;
}

const MARKET_IDS = new Set([0, 1, 2]);
const TTL_MS = 10_000;
const cache = new Map<number, { at: number; value: MarketActivity }>();
const inflight = new Map<number, Promise<MarketActivity>>();

async function load(id: number): Promise<MarketActivity> {
  const [holders, trades] = await Promise.all([marketHolders(id), marketTrades(id).catch(() => [])]);
  return { holders, trades, updatedAt: Date.now() };
}

/**
 * GET /api/market?id=0|1|2 — the perp market's open positions (holders) and its last 20 trades,
 * read from chain. Fixed ids only; one shared 10 s cache, and concurrent callers share one read.
 */
export async function GET(req: Request) {
  const id = Number(new URL(req.url).searchParams.get("id"));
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
