import { keeperKeypair } from "@/lib/keeper";
import { executeReachedTriggers, resolveExpiredMarkets } from "@/lib/keeper-jobs";
import { isAuthorized } from "@/lib/admin-auth";

export const dynamic = "force-dynamic";
/** Posting Pyth updates and confirming several transactions can take tens of seconds. */
export const maxDuration = 60;

/**
 * Executes every take-profit / stop-loss order whose price the live on-chain Pyth index has
 * reached (the program pays the caller 0.10 USDC), then resolves every expired, unresolved Flick
 * prediction market at its expiry price, so winners can claim without anyone running a script.
 * `.github/workflows/keeper.yml` calls it every 5 minutes with `Authorization: Bearer $CRON_SECRET`.
 */
export async function GET(req: Request): Promise<Response> {
  if (!isAuthorized(req, "cron")) return Response.json({ error: "unauthorized" }, { status: 401 });
  const keeper = keeperKeypair();
  if (!keeper) return Response.json({ error: "KEEPER_SECRET_KEY not set" }, { status: 500 });
  const triggers = await executeReachedTriggers(keeper);
  const resolved = await resolveExpiredMarkets(keeper).catch(() => []);
  return Response.json({ ...triggers, resolved }, { headers: { "Cache-Control": "no-store" } });
}
