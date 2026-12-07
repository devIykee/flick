import { pushFreshPythPrices } from "@/lib/push-prices";

export const dynamic = "force-dynamic";
/** Posting Pyth updates and confirming several transactions can take tens of seconds. */
export const maxDuration = 60;

/**
 * Refreshes the sponsored on-chain Pyth price accounts that `flick_perps` reads (Pyth Push
 * Oracle, shard 0) for SOL, BTC and ETH. Each caller receives a fresh `Response` built from
 * the deduplicated in-flight result so concurrent browsers never hit a disturbed body stream.
 */
export async function POST(): Promise<Response> {
  const { status, body } = await pushFreshPythPrices();
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}
