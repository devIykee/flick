import { keeperKeypair } from "@/lib/keeper";
import {
  ensureMirrorMarkets,
  ensureRollingMarkets,
  ensureSportsMarkets,
  executeReachedTriggers,
  resolveExpiredMarkets,
  resolveMirrorMarkets,
  resolveSportsMarkets,
} from "@/lib/keeper-jobs";
import { isAuthorized } from "@/lib/admin-auth";

export const dynamic = "force-dynamic";
/** Posting Pyth updates and confirming several transactions can take tens of seconds. */
export const maxDuration = 60;

/**
 * Executes every take-profit / stop-loss order whose price the live on-chain Pyth index has
 * reached (the program pays the caller 0.10 USDC), then resolves every expired, unresolved Flick
 * prediction market at its expiry price, so winners can claim without anyone running a script,
 * then settles finished football / NBA markets from the final score, then creates the next
 * missing rolling or sports market so the feed never runs dry.
 * `.github/workflows/keeper.yml` calls it every 5 minutes with `Authorization: Bearer $CRON_SECRET`.
 */
export async function GET(req: Request): Promise<Response> {
  if (!isAuthorized(req, "cron")) return Response.json({ error: "unauthorized" }, { status: 401 });
  const started = Date.now();
  const keeper = keeperKeypair();
  if (!keeper) return Response.json({ error: "KEEPER_SECRET_KEY not set" }, { status: 500 });
  const triggers = await executeReachedTriggers(keeper);
  const resolved = await resolveExpiredMarkets(keeper).catch(() => []);
  const sportsResolved = await resolveSportsMarkets(keeper).catch(() => []);
  const mirrorResolved = await resolveMirrorMarkets(keeper).catch(() => []);
  // Market creation is the slow part; skip it when this run is already long.
  const rolling =
    Date.now() - started < 25_000
      ? await ensureRollingMarkets(keeper).catch((err: unknown) => ({
          created: null,
          reason: err instanceof Error ? err.message.slice(0, 200) : "failed",
        }))
      : { created: null, reason: "deferred to next run" };
  // At most one market per run: a sports fixture only when no rolling market was made.
  const sports =
    rolling.created === null && Date.now() - started < 25_000
      ? await ensureSportsMarkets(keeper).catch((err: unknown) => ({
          created: null,
          reason: err instanceof Error ? err.message.slice(0, 200) : "failed",
        }))
      : { created: null, reason: "deferred to next run" };
  const world =
    rolling.created === null && sports.created === null && Date.now() - started < 25_000
      ? await ensureMirrorMarkets(keeper).catch((err: unknown) => ({
          created: null,
          reason: err instanceof Error ? err.message.slice(0, 200) : "failed",
        }))
      : { created: null, reason: "deferred to next run" };
  return Response.json(
    { ...triggers, resolved, sportsResolved, mirrorResolved, rolling, sports, world },
    { headers: { "Cache-Control": "no-store" } }
  );
}
