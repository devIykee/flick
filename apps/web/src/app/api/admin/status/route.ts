import {
  createReadOnlyPmAmmClient,
  DEFAULT_FLICK_PERPS_PROGRAM_ID,
  DEVNET_USDC_MINT,
  fetchPythPricesOnChain,
  getInsurancePda,
  getMarketAuthorityPda,
  getMarketPda,
  getMarketRiskPda,
  getPoolPda,
  PM_AMM_PROGRAM_ID,
} from "@flick/sdk";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { PublicKey } from "@solana/web3.js";

import { isAuthorized } from "@/lib/admin-auth";
import type { AdminMarketKind, AdminMarketRow, AdminStatus } from "@/lib/admin-types";
import { isCommunityMarketId } from "@/lib/community-markets";
import { dbFetchAdminActivity, fetchMergedCommunityApprovals, isDbConfigured } from "@/lib/db";
import { mirrorSource } from "@/lib/external-markets";
import type { MarketSymbol } from "@/lib/feed-types";
import { DEFAULT_KEEPER_ADDRESS, keeperKeypair } from "@/lib/keeper";
import { fetchTriggerOrders } from "@/lib/keeper-jobs";
import { PERP_MARKETS } from "@/lib/markets";
import { decodeInsuranceBalanceUsd, decodeMarket, decodePool, decodeRisk, fundingRatePerHour, oiCapBps } from "@/lib/perp-accounts";
import { probYesFromReserves } from "@/lib/prediction-price";
import { fetchResolverTerms, RESOLVER_PROGRAM } from "@/lib/resolver";
import { getConnection } from "@/lib/solana";
import { sportsEventId } from "@/lib/sports";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

const PERPS = new PublicKey(process.env.NEXT_PUBLIC_FLICK_PERPS_PROGRAM_ID ?? DEFAULT_FLICK_PERPS_PROGRAM_ID.toBase58());
const tokenAmount = (d: Buffer | undefined) => (d && d.length >= 72 ? Number(d.readBigUInt64LE(64)) / 1e6 : null);

async function batchAccountInfos(keys: PublicKey[]) {
  const connection = getConnection();
  const out: (Awaited<ReturnType<typeof connection.getAccountInfo>> | null)[] = [];
  for (let i = 0; i < keys.length; i += 100) {
    const slice = keys.slice(i, i + 100);
    const infos = await connection.getMultipleAccountsInfo(slice).catch(() => slice.map(() => null));
    out.push(...infos);
  }
  return out;
}

/** Everything the admin panel shows, read from chain in one pass. Admin auth required. */
export async function GET(req: Request): Promise<Response> {
  if (!isAuthorized(req, "admin")) return Response.json({ error: "unauthorized" }, { status: 401 });
  const connection = getConnection();
  const keeper = keeperKeypair();
  const keeperPubkey = keeper?.publicKey ?? new PublicKey(process.env.KEEPER_ADDRESS ?? DEFAULT_KEEPER_ADDRESS);
  const now = Math.floor(Date.now() / 1000);
  const marketPdas = PERP_MARKETS.map(({ marketId }) => getMarketPda(marketId, PERPS)[0]);

  const pm = await createReadOnlyPmAmmClient(connection, PM_AMM_PROGRAM_ID, DEVNET_USDC_MINT);
  const [prices, perpInfos, orders, terms, keeperSol, keeperUsdc, allPmMarkets, approvals, recentActivity] = await Promise.all([
    fetchPythPricesOnChain(connection),
    connection.getMultipleAccountsInfo([
      getPoolPda(PERPS)[0],
      getInsurancePda(PERPS)[0],
      ...marketPdas,
      ...marketPdas.map((m) => getMarketRiskPda(m, PERPS)[0]),
    ]),
    fetchTriggerOrders().catch(() => []),
    fetchResolverTerms().catch(() => new Map()),
    keeper ? connection.getBalance(keeper.publicKey).catch(() => 0) : Promise.resolve(0),
    keeper
      ? connection
          .getTokenAccountBalance(getAssociatedTokenAddressSync(DEVNET_USDC_MINT, keeper.publicKey))
          .then((b) => Number(b.value.amount) / 1e6)
          .catch(() => 0)
      : Promise.resolve(0),
    pm.fetchAllMarkets().catch(() => []),
    fetchMergedCommunityApprovals(connection, keeperPubkey, true).catch(() => new Map<string, boolean>()),
    dbFetchAdminActivity(40).catch(() => []),
  ]);

  const pool = perpInfos[0] ? decodePool(perpInfos[0].data) : null;
  const n = PERP_MARKETS.length;
  const markets: AdminStatus["perps"]["markets"] = [];
  PERP_MARKETS.forEach(({ symbol }, i) => {
    const m = perpInfos[2 + i] ? decodeMarket(perpInfos[2 + i]!.data) : null;
    if (!m) return;
    const risk = perpInfos[2 + n + i] ? decodeRisk(perpInfos[2 + n + i]!.data) : null;
    markets.push({
      symbol,
      longOiUsd: m.longOiUsd,
      shortOiUsd: m.shortOiUsd,
      oiCapUsd: pool ? (pool.tvlUsd * oiCapBps(m, risk)) / 10_000 : 0,
      fundingPerHour: fundingRatePerHour(m),
      longCount: m.longCount,
      shortCount: m.shortCount,
      paused: m.paused,
    });
  });

  // All Flick pm-AMM markets (USDC collateral)
  const flickPm = allPmMarkets.filter((m) => m.account.collateralMint.equals(DEVNET_USDC_MINT));
  const pmByAddress = new Map(flickPm.map((m) => [m.publicKey.toBase58(), m.account]));

  // Batch-read all Flick market vaults AND all keyless flick_resolver PDA fee ATAs
  const termList = [...terms.values()].sort((a, b) => b.expiryTs - a.expiryTs);
  const resolverFeeAtas = termList.map((t) =>
    getAssociatedTokenAddressSync(DEVNET_USDC_MINT, getMarketAuthorityPda(t.market, RESOLVER_PROGRAM)[0], true)
  );
  const [allVaultInfos, resolverFeeInfos] = await Promise.all([
    batchAccountInfos(flickPm.map((m) => m.account.vault)),
    batchAccountInfos(resolverFeeAtas),
  ]);

  const vaultUsdByMarket = new Map<string, number | null>();
  let pmAmmLiquidityUsd = 0;
  flickPm.forEach((entry, i) => {
    const usd = tokenAmount(allVaultInfos[i]?.data);
    vaultUsdByMarket.set(entry.publicKey.toBase58(), usd);
    if (usd !== null) pmAmmLiquidityUsd += usd;
  });

  let resolverPdaFeesUsd = 0;
  for (const info of resolverFeeInfos) {
    const amt = tokenAmount(info?.data);
    if (amt !== null) resolverPdaFeesUsd += amt;
  }

  const predictions: AdminStatus["predictions"] = termList.map((t) => {
    const addr = t.market.toBase58();
    const m = pmByAddress.get(addr);
    const prob = m && !t.resolved ? probYesFromReserves(m, now) : null;
    return {
      market: addr,
      question: m ? Buffer.from(m.name).toString("utf8").replace(/\0+$/, "").trim() : addr,
      symbol: t.symbol,
      strikeUsd: t.strikeUsd,
      expiryTs: t.expiryTs,
      status: t.resolved ? "resolved" : t.expiryTs <= now ? "awaiting resolution" : "live",
      winner: t.winner,
      resolvedPriceUsd: t.resolvedPriceUsd,
      probYes: prob !== null && Number.isFinite(prob) ? prob : null,
      liquidityUsd: vaultUsdByMarket.get(addr) ?? null,
    };
  });

  const modRank = { pending: 0, approved: 1, hidden: 2 } as const;
  const communityMarkets: AdminStatus["communityMarkets"] = [];
  const allMarkets: AdminMarketRow[] = [];
  let keeperFeeMarkets = 0;
  let pmAmmActiveMarkets = 0;

  for (const entry of flickPm) {
    const a = entry.account;
    const addr = entry.publicKey.toBase58();
    const id = BigInt(a.marketId.toString());
    const term = terms.get(addr);
    const expiryTs = term?.expiryTs ?? Number(a.endTs.toString());
    const resolved = Boolean(a.resolved || term?.resolved);
    const prob = !resolved && BigInt(a.lZero.toString()) > 0n ? probYesFromReserves(a, now) : null;
    const ws = Number(a.winningSide);
    const winner: "yes" | "no" | null =
      term?.winner ?? (resolved ? (ws === 1 ? "yes" : ws === 2 ? "no" : null) : null);
    const status: AdminMarketRow["status"] = resolved ? "resolved" : expiryTs <= now ? "awaiting resolution" : "live";
    if (status === "live" && BigInt(a.lZero.toString()) > 0n) pmAmmActiveMarkets += 1;

    const keeperOwned = a.authority.equals(keeperPubkey);
    if (keeperOwned) keeperFeeMarkets += 1;

    let kind: AdminMarketKind = "other";
    let moderation: AdminMarketRow["moderation"] = null;
    if (isCommunityMarketId(id)) {
      kind = "community";
      const decision = approvals.get(addr);
      moderation = decision === true ? "approved" : decision === false ? "hidden" : "pending";
      communityMarkets.push({
        market: addr,
        question: Buffer.from(a.name).toString("utf8").replace(/\0+$/, "").trim() || addr,
        creator: a.authority.toBase58(),
        expiryTs,
        probYes: prob !== null && Number.isFinite(prob) ? prob : null,
        liquidityUsd: vaultUsdByMarket.get(addr) ?? null,
        moderation,
        marketStatus: resolved ? "resolved" : expiryTs <= now ? "expired" : "live",
        winner,
      });
    } else if (term) {
      kind = "pyth";
    } else if (sportsEventId(id) !== null) {
      kind = "sports";
    } else {
      const mSrc = mirrorSource(id);
      if (mSrc) kind = mSrc.source;
    }

    allMarkets.push({
      market: addr,
      question: Buffer.from(a.name).toString("utf8").replace(/\0+$/, "").trim() || addr,
      kind,
      authority: a.authority.toBase58(),
      keeperOwned,
      symbol: term?.symbol ?? null,
      strikeUsd: term?.strikeUsd ?? null,
      expiryTs,
      status,
      winner,
      resolvedPriceUsd: term?.resolvedPriceUsd ?? null,
      probYes: prob !== null && Number.isFinite(prob) ? prob : null,
      liquidityUsd: vaultUsdByMarket.get(addr) ?? null,
      moderation,
    });
  }

  communityMarkets.sort((a, b) => modRank[a.moderation] - modRank[b.moderation] || b.expiryTs - a.expiryTs);

  const statusOrder = { "awaiting resolution": 0, live: 1, resolved: 2 } as const;
  allMarkets.sort((a, b) => statusOrder[a.status] - statusOrder[b.status] || b.expiryTs - a.expiryTs);

  const body: AdminStatus = {
    config: {
      pythApiKey: Boolean(process.env.PYTH_API_KEY),
      keeperKey: keeper !== null,
      cronSecret: Boolean(process.env.CRON_SECRET),
      adminSecret: Boolean(process.env.ADMIN_SECRET),
      faucetAuthority: Boolean(process.env.FAUCET_AUTHORITY_SECRET_KEY),
      database: isDbConfigured(),
    },
    keeper: keeper ? { address: keeper.publicKey.toBase58(), sol: keeperSol / 1e9, usdc: keeperUsdc } : null,
    oracle: (Object.entries(prices) as [MarketSymbol, (typeof prices)[MarketSymbol]][]).map(([symbol, p]) => ({
      symbol,
      priceUsd: p.priceUsd,
      ageSecs: now - p.publishTime,
      paused: p.isPaused,
    })),
    fees: {
      keeperUsdcBalance: keeper ? keeperUsdc : null,
      keeperFeeMarkets,
      resolverPdaFeesUsd: Math.round(resolverPdaFeesUsd * 100) / 100,
      pmAmmLiquidityUsd: Math.round(pmAmmLiquidityUsd * 100) / 100,
      pmAmmActiveMarkets,
      pmAmmTotalMarkets: flickPm.length,
      perpsCumulativeFeesUsd: pool?.cumulativeFeesUsd ?? null,
    },
    perps: {
      poolTvlUsd: pool?.tvlUsd ?? null,
      feeBps: pool?.feeBps ?? null,
      cumulativeFeesUsd: pool?.cumulativeFeesUsd ?? null,
      insuranceUsd: perpInfos[1] ? decodeInsuranceBalanceUsd(perpInfos[1].data) : null,
      triggerOrders: orders.length,
      markets,
    },
    predictions,
    communityMarkets,
    allMarkets,
    recentActivity,
    updatedAt: Date.now(),
  };
  return Response.json(body, { headers: { "Cache-Control": "no-store" } });
}
