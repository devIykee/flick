import { PublicKey } from "@solana/web3.js";

import { isAuthorized } from "@/lib/admin-auth";
import { ASSET_SYMBOLS } from "@/lib/assets";
import type { AdminAction } from "@/lib/admin-types";
import { keeperKeypair } from "@/lib/keeper";
import {
  ensureMirrorMarkets,
  ensureSportsMarkets,
  executeReachedTriggers,
  resolveExpiredMarkets,
  resolveMarket,
  resolveMirrorMarkets,
  resolveSportsMarkets,
} from "@/lib/keeper-jobs";
import { addLiquidity, createMarket, mintUsdc, proposeTerms } from "@/lib/market-admin";
import { pushPrices } from "@/lib/price-push";
import { fetchResolverTerms } from "@/lib/resolver";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const SYMBOLS = new Set<string>(ASSET_SYMBOLS);
/** Per-call ceilings so a mistyped number cannot drain or flood anything. */
const MAX_LIQUIDITY_USD = 10_000;
const MAX_MINT_USD = 50_000;

function bad(message: string, status = 400): Response {
  return Response.json({ ok: false, error: message }, { status });
}

/** The error with its program logs (admin-only, so the full detail helps). */
function errorText(err: unknown): string {
  if (!(err instanceof Error)) return "failed";
  const logs = (err as Error & { logs?: string[] }).logs;
  return logs?.length ? `${err.message.split("\n")[0]}\n${logs.slice(-12).join("\n")}` : err.message.slice(0, 1500);
}

/**
 * Operator actions behind the admin panel. Admin auth required. Every action signs with the
 * keeper wallet (`KEEPER_SECRET_KEY`), except minting, which uses the mock-USDC mint authority.
 */
export async function POST(req: Request): Promise<Response> {
  if (!isAuthorized(req, "admin")) return bad("unauthorized", 401);
  const keeper = keeperKeypair();
  if (!keeper) return bad("KEEPER_SECRET_KEY not set", 503);
  let body: AdminAction;
  try {
    body = (await req.json()) as AdminAction;
  } catch {
    return bad("invalid JSON");
  }

  try {
    switch (body.action) {
      case "run-keeper": {
        const triggers = await executeReachedTriggers(keeper);
        const resolved = await resolveExpiredMarkets(keeper);
        const sportsResolved = await resolveSportsMarkets(keeper);
        const mirrorResolved = await resolveMirrorMarkets(keeper);
        return Response.json({ ok: true, ...triggers, resolved, sportsResolved, mirrorResolved });
      }
      case "push-prices": {
        const { status, body: result } = await pushPrices(true);
        return Response.json({ ok: status === 200, ...result }, { status });
      }
      case "resolve": {
        const terms = (await fetchResolverTerms()).get(body.market);
        if (!terms) return bad("not a flick_resolver market");
        if (terms.resolved) return bad("already resolved");
        if (terms.expiryTs > Date.now() / 1000) return bad("not expired yet");
        return Response.json({ ok: true, outcome: await resolveMarket(keeper, terms) });
      }
      case "propose-market":
      case "create-market": {
        if (!SYMBOLS.has(body.symbol)) return bad("unknown asset");
        if (!Number.isFinite(body.expiryTs)) return bad("bad expiry");
        const terms = await proposeTerms(body.symbol, Math.floor(body.expiryTs), body.strikeUsd);
        if (body.action === "propose-market") return Response.json({ ok: true, terms });
        if (!(body.liquidityUsd > 0 && body.liquidityUsd <= MAX_LIQUIDITY_USD)) return bad(`liquidity must be 1–${MAX_LIQUIDITY_USD}`);
        return Response.json({ ok: true, terms, ...(await createMarket(keeper, terms, body.liquidityUsd)) });
      }
      case "add-liquidity": {
        if (!(body.liquidityUsd > 0 && body.liquidityUsd <= MAX_LIQUIDITY_USD)) return bad(`liquidity must be 1–${MAX_LIQUIDITY_USD}`);
        return Response.json({ ok: true, signature: await addLiquidity(keeper, new PublicKey(body.market), body.liquidityUsd) });
      }
      case "fund-keeper": {
        if (!(body.usdc > 0 && body.usdc <= MAX_MINT_USD)) return bad(`amount must be 1–${MAX_MINT_USD}`);
        return Response.json({ ok: true, signature: await mintUsdc(keeper.publicKey, body.usdc) });
      }
      case "mirror-next":
        return Response.json({ ok: true, ...(await ensureMirrorMarkets(keeper)) });
      case "sports-next":
        return Response.json({ ok: true, ...(await ensureSportsMarkets(keeper)) });
      default:
        return bad("unknown action");
    }
  } catch (err) {
    return Response.json({ ok: false, error: errorText(err) }, { status: 500 });
  }
}
