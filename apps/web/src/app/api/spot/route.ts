import { evaluatePythPrice } from "@flick/sdk";

import { ASSET_SYMBOLS, ASSETS, type AssetSymbol } from "@/lib/assets";
import { hermesConfig } from "@/lib/server-env";

export const dynamic = "force-dynamic";

/** One Hermes call serves every visitor for this long. */
const CACHE_MS = 2_000;

/** `GET /api/spot` body: latest Pyth price per listed asset. */
export type SpotResponse = Partial<Record<AssetSymbol, { priceUsd: number; publishTime: number }>>;

let cached: { at: number; body: SpotResponse } | null = null;
let inflight: Promise<SpotResponse> | null = null;

/**
 * Latest Pyth prices for every listed asset (`lib/assets.ts`), from Hermes. Prediction cards on
 * assets without a sponsored on-chain account use these to show the live price against the
 * strike. Hermes needs the server-side API key, so the browser cannot call it directly.
 */
export async function GET(): Promise<Response> {
  const cfg = hermesConfig();
  if (!cfg) return Response.json({} satisfies SpotResponse, { status: 503, headers: { "Cache-Control": "no-store" } });
  if (!cached || Date.now() - cached.at > CACHE_MS) {
    if (!inflight) {
      const q = new URLSearchParams({ parsed: "true", encoding: "hex" });
      for (const s of ASSET_SYMBOLS) q.append("ids[]", ASSETS[s].feedId);
      inflight = (async () => {
        const res = await fetch(`${cfg.url}/v2/updates/price/latest?${q.toString()}`, {
          headers: { Authorization: `Bearer ${cfg.apiKey}` },
          cache: "no-store",
        });
        if (!res.ok) throw new Error(`hermes ${res.status}`);
        const json = (await res.json()) as {
          parsed: { id: string; price: { price: string; conf: string; expo: number; publish_time: number } }[];
        };
        const body: SpotResponse = {};
        for (const p of json.parsed) {
          const symbol = ASSET_SYMBOLS.find((s) => ASSETS[s].feedId === p.id.replace(/^0x/, ""));
          if (!symbol) continue;
          const snap = evaluatePythPrice(p.id, p.price.price, p.price.conf, p.price.expo, p.price.publish_time, p.price.publish_time);
          body[symbol] = { priceUsd: snap.priceUsd, publishTime: p.price.publish_time };
        }
        cached = { at: Date.now(), body };
        return body;
      })().finally(() => {
        inflight = null;
      });
    }
    try {
      await inflight;
    } catch {
      if (!cached) return Response.json({} satisfies SpotResponse, { status: 502, headers: { "Cache-Control": "no-store" } });
    }
  }
  return Response.json(cached!.body, {
    headers: { "Cache-Control": "public, s-maxage=3, stale-while-revalidate=6" },
  });
}
