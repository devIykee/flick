import { fetchPythRawPrices } from "@flick/sdk";

import type { PricesResponse } from "@/lib/feed-types";
import { FEED_IDS } from "@/lib/markets";
import { hermesOptions } from "@/lib/server-env";

export const dynamic = "force-dynamic";

/**
 * Relays the latest raw Pyth prices. Hermes needs an API key and rejects browser access tokens,
 * so the browser polls this instead. The 1s fetch cache collapses concurrent clients into one
 * Hermes call per second.
 */
export async function GET(): Promise<Response> {
  try {
    const raw = await fetchPythRawPrices(FEED_IDS, {
      ...hermesOptions(),
      init: { next: { revalidate: 1 } },
    });
    const body: PricesResponse = { prices: Object.values(raw) };
    return Response.json(body, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ error: "prices unavailable" }, { status: 502 });
  }
}
