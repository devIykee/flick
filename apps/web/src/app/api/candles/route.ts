import { ASSET_SYMBOLS, type AssetSymbol } from "@/lib/assets";

export const dynamic = "force-dynamic";

/** One OHLC candle: time (Unix s), open, high, low, close, volume (base units). */
export type Candle = [number, number, number, number, number, number];

/** Timeframes the chart offers → Coinbase granularity in seconds. */
export const TIMEFRAMES = { "5m": 300, "15m": 900, "1h": 3600, "6h": 21_600, "1d": 86_400 } as const;
export type Timeframe = keyof typeof TIMEFRAMES;

/** Coinbase products for every listed asset (all checked to serve candles, 2026-12-07). */
const PRODUCTS = Object.fromEntries(ASSET_SYMBOLS.map((s) => [s, `${s}-USD`])) as Record<AssetSymbol, string>;
const CACHE_MS = 15_000;
const cache = new Map<string, { at: number; body: Candle[] }>();

/**
 * OHLCV candles for a listed asset (perps and price predictions) from Coinbase Exchange's public market-data API (no key).
 * Pyth's history endpoints now need a key and serve single prices, not candles, so the chart
 * uses spot candles from a major venue; trades still execute and settle on Pyth's price, and the
 * chart says where its candles come from. Oldest first, up to 300 per request; 15 s cache.
 */
export async function GET(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const symbol = url.searchParams.get("symbol");
  const tf = url.searchParams.get("tf") ?? "1h";
  if (!symbol || !Object.hasOwn(PRODUCTS, symbol) || !Object.hasOwn(TIMEFRAMES, tf)) {
    return Response.json(
      { error: "symbol must be a listed asset; tf one of 5m, 15m, 1h, 6h, 1d" },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }
  const sym = symbol as AssetSymbol;
  const frame = tf as Timeframe;
  const key = `${sym}:${frame}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) {
    return Response.json(hit.body, { headers: { "Cache-Control": "no-store" } });
  }
  try {
    const res = await fetch(`https://api.exchange.coinbase.com/products/${PRODUCTS[sym]}/candles?granularity=${TIMEFRAMES[frame]}`, {
      headers: { "User-Agent": "flick" },
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`coinbase ${res.status}`);
    // Coinbase rows are [time, low, high, open, close, volume], newest first.
    const rows = (await res.json()) as unknown;
    if (!Array.isArray(rows)) throw new Error("unexpected coinbase payload");
    const body: Candle[] = rows
      .filter((r): r is [number, number, number, number, number, number] => Array.isArray(r) && r.length >= 6)
      .map(([t, low, high, open, close, vol]) => [t, open, high, low, close, vol] as Candle)
      .reverse();
    cache.set(key, { at: Date.now(), body });
    return Response.json(body, { headers: { "Cache-Control": "no-store" } });
  } catch {
    if (hit) return Response.json(hit.body, { headers: { "Cache-Control": "no-store" } });
    return Response.json({ error: "candles unavailable" }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}
