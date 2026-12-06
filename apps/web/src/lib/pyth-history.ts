import "server-only";

import { evaluatePythPrice } from "@flick/sdk";

import { hermesConfig } from "./server-env";

interface HermesParsed {
  id: string;
  price: { price: string; conf: string; expo: number; publish_time: number };
}

/**
 * USD prices published at `publishTime` for each feed, from Hermes. On-chain accounts only hold
 * the latest update, so history is the one thing that still needs Hermes (and its API key).
 *
 * @returns feedId -> USD, or null when no key is configured or Hermes fails.
 */
export async function fetchHistoricalUsd(
  feedIds: readonly string[],
  publishTime: number,
  revalidateSecs: number
): Promise<Record<string, number> | null> {
  const cfg = hermesConfig();
  if (!cfg) return null;
  const params = new URLSearchParams({ parsed: "true", encoding: "hex" });
  for (const id of feedIds) params.append("ids[]", id);
  try {
    const res = await fetch(`${cfg.url}/v2/updates/price/${publishTime}?${params.toString()}`, {
      headers: { Authorization: `Bearer ${cfg.apiKey}` },
      next: { revalidate: revalidateSecs },
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { parsed?: HermesParsed[] };
    const out: Record<string, number> = {};
    for (const p of json.parsed ?? []) {
      // Evaluated at its own publish time: history is stale by definition, only the value matters.
      const snap = evaluatePythPrice(p.id, p.price.price, p.price.conf, p.price.expo, p.price.publish_time, p.price.publish_time);
      if (snap.priceUsd > 0) out[p.id] = snap.priceUsd;
    }
    return out;
  } catch {
    return null;
  }
}
