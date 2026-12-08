import type { MarketSymbol } from "@/lib/feed-types";

export const dynamic = "force-dynamic";

const API = "https://perp-api.phoenix.trade/v1";
const SYMBOLS: MarketSymbol[] = ["SOL", "BTC", "ETH"];
const CACHE_MS = 3_000;

/** `GET /api/phoenix` body: Phoenix's live mainnet mark price per perp we list. */
export type PhoenixResponse = Partial<Record<MarketSymbol, number>>;

let cached: { at: number; body: PhoenixResponse } | null = null;
let inflight: Promise<PhoenixResponse> | null = null;

/**
 * Mark prices from Phoenix (phoenix.trade), the Solana perps exchange and hackathon judging
 * partner, via its public API (`GET /v1/market/{symbol}/mark-price`, no key). Flick shows them as
 * a reference next to its own devnet perps, so a trader sees where the deepest Solana perps book
 * is trading, and links to Phoenix for real-money trading. Read-only; server-side with a 3 s cache.
 */
export async function GET(): Promise<Response> {
  if (!cached || Date.now() - cached.at > CACHE_MS) {
    if (!inflight) {
      inflight = (async () => {
        const entries = await Promise.all(
          SYMBOLS.map(async (s) => {
            try {
              const res = await fetch(`${API}/market/${s}/mark-price`, { cache: "no-store" });
              if (!res.ok) return null;
              const j = (await res.json()) as { markPrice?: { price?: number } };
              const price = j.markPrice?.price;
              return typeof price === "number" && price > 0 ? ([s, price] as const) : null;
            } catch {
              return null;
            }
          })
        );
        const body = Object.fromEntries(entries.filter((e) => e !== null)) as PhoenixResponse;
        if (Object.keys(body).length > 0 || !cached) {
          cached = { at: Date.now(), body };
        }
        return cached.body;
      })().finally(() => {
        inflight = null;
      });
    }
    await inflight;
  }
  const body = cached?.body ?? {};
  const healthy = Object.keys(body).length > 0;
  return Response.json(body, {
    headers: { "Cache-Control": healthy ? "public, s-maxage=4, stale-while-revalidate=8" : "no-store" },
  });
}
