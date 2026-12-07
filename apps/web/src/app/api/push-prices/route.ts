import { pushPrices } from "@/lib/price-push";

export const dynamic = "force-dynamic";
/** Posting Pyth updates and confirming several transactions can take tens of seconds. */
export const maxDuration = 60;

/**
 * Keeps the on-chain Pyth prices fresh while the app is open (`hooks/use-oracle-refresh.ts`
 * calls it). No auth: `pushPrices` is a no-op while prices are fresh and rate-limited otherwise.
 */
export async function POST(): Promise<Response> {
  const { status, body } = await pushPrices();
  return Response.json(body, { status });
}
