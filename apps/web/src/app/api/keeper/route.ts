import { isAuthorized } from "@/lib/admin-auth";
import { keeperKeypair } from "@/lib/keeper";
import { runKeeperRound } from "@/lib/keeper-round";

export const dynamic = "force-dynamic";
/** Posting Pyth updates and confirming several transactions can take tens of seconds. */
export const maxDuration = 60;

/**
 * One keeper round (`runKeeperRound`): execute reached TP/SL orders, settle expired price, sports
 * and mirrored markets, then create up to one Polymarket / Panta, one sports and one rolling
 * price market. `.github/workflows/keeper.yml` calls it every 5 minutes with
 * `Authorization: Bearer $CRON_SECRET`; `/api/feed` also starts rounds while the app is in use.
 */
export async function GET(req: Request): Promise<Response> {
  if (!isAuthorized(req, "cron")) return Response.json({ error: "unauthorized" }, { status: 401 });
  const keeper = keeperKeypair();
  if (!keeper) return Response.json({ error: "KEEPER_SECRET_KEY not set" }, { status: 500 });
  return Response.json(await runKeeperRound(keeper), { headers: { "Cache-Control": "no-store" } });
}
