import { createReadOnlyPmAmmClient, DEVNET_USDC_MINT, PM_AMM_PROGRAM_ID } from "@flick/sdk";
import { PublicKey, sendAndConfirmTransaction, Transaction } from "@solana/web3.js";

import { isAuthorized } from "@/lib/admin-auth";
import { ASSET_SYMBOLS } from "@/lib/assets";
import type { AdminAction } from "@/lib/admin-types";
import { buildApproveMarketIx, invalidateApprovalsCache } from "@/lib/community-markets";
import { dbInsertAdminActivity, dbUpsertCommunityApproval, isDbConfigured } from "@/lib/db";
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
import { addLiquidity, createMarket, mintUsdc, proposeTerms, transferKeeperUsdc } from "@/lib/market-admin";
import { invalidateFlickMarketsCache } from "@/lib/pm-markets";
import { pushPrices } from "@/lib/price-push";
import { fetchResolverTerms } from "@/lib/resolver";
import { getConnection } from "@/lib/solana";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const SYMBOLS = new Set<string>(ASSET_SYMBOLS);
/** Per-call ceilings so a mistyped number cannot drain or flood anything. */
const MAX_LIQUIDITY_USD = 10_000;
const MAX_MINT_USD = 50_000;

function bad(message: string, status = 400): Response {
  return Response.json({ ok: false, error: message }, { status, headers: { "Cache-Control": "no-store" } });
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

  const noStore = { headers: { "Cache-Control": "no-store" } };
  const record = async (label: string, payload: Record<string, unknown>, status = 200) => {
    if (body.action !== "propose-market") {
      await dbInsertAdminActivity(label, status < 400, JSON.stringify(payload));
    }
    return Response.json(payload, { status, ...noStore });
  };

  try {
    switch (body.action) {
      case "run-keeper": {
        const triggers = await executeReachedTriggers(keeper);
        const resolved = await resolveExpiredMarkets(keeper);
        const sportsResolved = await resolveSportsMarkets(keeper);
        const mirrorResolved = await resolveMirrorMarkets(keeper);
        invalidateFlickMarketsCache();
        return await record("run keeper", { ok: true, ...triggers, resolved, sportsResolved, mirrorResolved });
      }
      case "push-prices": {
        const { status, body: result } = await pushPrices(true);
        return await record("push pyth prices", { ok: status === 200, ...result }, status);
      }
      case "resolve": {
        const terms = (await fetchResolverTerms()).get(body.market);
        if (!terms) return bad("not a flick_resolver market");
        if (terms.resolved) return bad("already resolved");
        if (terms.expiryTs > Date.now() / 1000) return bad("not expired yet");
        const outcome = await resolveMarket(keeper, terms);
        invalidateFlickMarketsCache();
        return await record(`resolve ${body.market.slice(0, 6)}`, { ok: true, outcome });
      }
      case "resolve-keeper-market": {
        if (body.side !== "yes" && body.side !== "no") return bad("side must be yes or no");
        let marketKey: PublicKey;
        try {
          marketKey = new PublicKey(body.market);
        } catch {
          return bad("invalid market address");
        }
        const connection = getConnection();
        const pm = await createReadOnlyPmAmmClient(connection, PM_AMM_PROGRAM_ID, DEVNET_USDC_MINT);
        const market = await pm.fetchMarket(marketKey).catch(() => null);
        if (!market) return bad("market not found");
        if (!market.authority.equals(keeper.publicKey)) return bad("keeper is not authority on this market");
        if (market.resolved) return bad("already resolved");
        if (Number(market.endTs.toString()) > Date.now() / 1000) return bad("not expired yet");
        const ix = await pm.ix.resolveMarket({ signer: keeper.publicKey, market: marketKey, side: body.side });
        const signature = await sendAndConfirmTransaction(connection, new Transaction().add(ix), [keeper], {
          commitment: "confirmed",
        });
        invalidateFlickMarketsCache();
        return await record(`settle ${body.side.toUpperCase()} (${body.market.slice(0, 6)})`, {
          ok: true,
          market: body.market,
          side: body.side,
          signature,
        });
      }
      case "propose-market":
      case "create-market": {
        if (!SYMBOLS.has(body.symbol)) return bad("unknown asset");
        if (!Number.isFinite(body.expiryTs)) return bad("bad expiry");
        if (body.strikeUsd !== undefined && (!Number.isFinite(body.strikeUsd) || body.strikeUsd <= 0)) {
          return bad("bad strike");
        }
        const terms = await proposeTerms(body.symbol, Math.floor(body.expiryTs), body.strikeUsd);
        if (body.action === "propose-market") return Response.json({ ok: true, terms }, noStore);
        if (!Number.isFinite(body.liquidityUsd) || !(body.liquidityUsd > 0 && body.liquidityUsd <= MAX_LIQUIDITY_USD)) {
          return bad(`liquidity must be 1–${MAX_LIQUIDITY_USD}`);
        }
        const created = await createMarket(keeper, terms, body.liquidityUsd);
        invalidateFlickMarketsCache();
        return await record(`publish ${body.symbol} market`, { ok: true, terms, ...created });
      }
      case "add-liquidity": {
        if (!Number.isFinite(body.liquidityUsd) || !(body.liquidityUsd > 0 && body.liquidityUsd <= MAX_LIQUIDITY_USD)) {
          return bad(`liquidity must be 1–${MAX_LIQUIDITY_USD}`);
        }
        let marketKey: PublicKey;
        try {
          marketKey = new PublicKey(body.market);
        } catch {
          return bad("invalid market address");
        }
        const signature = await addLiquidity(keeper, marketKey, body.liquidityUsd);
        invalidateFlickMarketsCache();
        return await record(`add $${body.liquidityUsd} liquidity`, {
          ok: true,
          signature,
        });
      }
      case "fund-keeper": {
        if (!Number.isFinite(body.usdc) || !(body.usdc > 0 && body.usdc <= MAX_MINT_USD)) {
          return bad(`amount must be 1–${MAX_MINT_USD}`);
        }
        return await record(`mint $${body.usdc} test USDC`, { ok: true, signature: await mintUsdc(keeper.publicKey, body.usdc) });
      }
      case "send-usdc": {
        if (body.source !== "keeper" && body.source !== "mint") {
          return bad("source must be keeper or mint");
        }
        if (!Number.isFinite(body.usdc) || !(body.usdc > 0 && body.usdc <= MAX_MINT_USD)) {
          return bad(`amount must be 1–${MAX_MINT_USD}`);
        }
        let recipientKey: PublicKey;
        try {
          recipientKey = new PublicKey(body.recipient);
        } catch {
          return bad("invalid recipient wallet address");
        }
        if (body.source === "keeper") {
          if (recipientKey.equals(keeper.publicKey)) {
            return bad("recipient is already the keeper wallet");
          }
          const signature = await transferKeeperUsdc(keeper, recipientKey, body.usdc);
          return await record(`send $${body.usdc} USDC to ${recipientKey.toBase58().slice(0, 6)}`, {
            ok: true,
            source: "keeper",
            recipient: recipientKey.toBase58(),
            usdc: body.usdc,
            signature,
          });
        }
        const signature = await mintUsdc(recipientKey, body.usdc);
        return await record(`mint $${body.usdc} USDC to ${recipientKey.toBase58().slice(0, 6)}`, {
          ok: true,
          source: "mint",
          recipient: recipientKey.toBase58(),
          usdc: body.usdc,
          signature,
        });
      }
      case "mirror-next": {
        const res = await ensureMirrorMarkets(keeper);
        invalidateFlickMarketsCache();
        return await record("create next mirror market", { ok: true, ...res });
      }
      case "sports-next": {
        const res = await ensureSportsMarkets(keeper);
        invalidateFlickMarketsCache();
        return await record("create next sports market", { ok: true, ...res });
      }
      case "approve-market": {
        if (typeof body.approved !== "boolean") return bad("approved must be boolean");
        let marketKey: PublicKey;
        try {
          marketKey = new PublicKey(body.market);
        } catch {
          return bad("invalid market address");
        }
        const ix = buildApproveMarketIx(keeper.publicKey, marketKey, body.approved);
        const signature = await sendAndConfirmTransaction(
          getConnection(),
          new Transaction().add(ix),
          [keeper],
          { commitment: "confirmed" }
        );
        if (isDbConfigured()) {
          await dbUpsertCommunityApproval(body.market, body.approved, signature).catch(() => undefined);
        }
        invalidateApprovalsCache();
        return await record(`${body.approved ? "approve" : "hide"} market (${body.market.slice(0, 6)})`, {
          ok: true,
          market: body.market,
          approved: body.approved,
          signature,
        });
      }
      default:
        return bad("unknown action");
    }
  } catch (err) {
    const msg = errorText(err);
    await dbInsertAdminActivity(body.action, false, msg);
    return Response.json({ ok: false, error: msg }, { status: 500, ...noStore });
  }
}
