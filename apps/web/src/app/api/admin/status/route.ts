import {
  createReadOnlyPmAmmClient,
  DEFAULT_FLICK_PERPS_PROGRAM_ID,
  DEVNET_USDC_MINT,
  fetchPythPricesOnChain,
  getInsurancePda,
  getMarketPda,
  getMarketRiskPda,
  getPoolPda,
  PM_AMM_PROGRAM_ID,
} from "@flick/sdk";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { PublicKey } from "@solana/web3.js";

import { isAuthorized } from "@/lib/admin-auth";
import type { AdminStatus } from "@/lib/admin-types";
import { fetchCommunityApprovals, isCommunityMarketId } from "@/lib/community-markets";
import type { MarketSymbol } from "@/lib/feed-types";
import { DEFAULT_KEEPER_ADDRESS, keeperKeypair } from "@/lib/keeper";
import { fetchTriggerOrders } from "@/lib/keeper-jobs";
import { PERP_MARKETS } from "@/lib/markets";
import { decodeInsuranceBalanceUsd, decodeMarket, decodePool, decodeRisk, fundingRatePerHour, oiCapBps } from "@/lib/perp-accounts";
import { probYesFromReserves } from "@/lib/prediction-price";
import { fetchResolverTerms } from "@/lib/resolver";
import { getConnection } from "@/lib/solana";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

const PERPS = new PublicKey(process.env.NEXT_PUBLIC_FLICK_PERPS_PROGRAM_ID ?? DEFAULT_FLICK_PERPS_PROGRAM_ID.toBase58());
const tokenAmount = (d: Buffer | undefined) => (d && d.length >= 72 ? Number(d.readBigUInt64LE(64)) / 1e6 : null);

/** Everything the admin panel shows, read from chain in one pass. Admin auth required. */
export async function GET(req: Request): Promise<Response> {
  if (!isAuthorized(req, "admin")) return Response.json({ error: "unauthorized" }, { status: 401 });
  const connection = getConnection();
  const keeper = keeperKeypair();
  const keeperPubkey = keeper?.publicKey ?? new PublicKey(process.env.KEEPER_ADDRESS ?? DEFAULT_KEEPER_ADDRESS);
  const now = Math.floor(Date.now() / 1000);
  const marketPdas = PERP_MARKETS.map(({ marketId }) => getMarketPda(marketId, PERPS)[0]);

  const pm = await createReadOnlyPmAmmClient(connection, PM_AMM_PROGRAM_ID, DEVNET_USDC_MINT);
  const [prices, perpInfos, orders, terms, keeperSol, keeperUsdc, allPmMarkets, approvals] = await Promise.all([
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
    fetchCommunityApprovals(connection, keeperPubkey, true).catch(() => new Map<string, boolean>()),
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

  const pmByAddress = new Map(allPmMarkets.map((m) => [m.publicKey.toBase58(), m.account]));

  // Predictions: every resolver market with its live pm-AMM state.
  const termList = [...terms.values()].sort((a, b) => b.expiryTs - a.expiryTs);
  const pmMarkets = termList.map((t) => pmByAddress.get(t.market.toBase58()) ?? null);

  // Community custom markets (Mode B: 5_000_000_000..5_999_999_999) awaiting or having admin review.
  const rawCommunity = allPmMarkets.filter(
    (m) => m.account.collateralMint.equals(DEVNET_USDC_MINT) && isCommunityMarketId(BigInt(m.account.marketId.toString()))
  );

  const vaultKeys = [
    ...pmMarkets.map((m, i) => m?.vault ?? termList[i]!.market),
    ...rawCommunity.map((m) => m.account.vault),
  ];
  const vaults = vaultKeys.length > 0 ? await connection.getMultipleAccountsInfo(vaultKeys).catch(() => vaultKeys.map(() => null)) : [];

  const predictions: AdminStatus["predictions"] = termList.map((t, i) => {
    const m = pmMarkets[i];
    const prob = m && !t.resolved ? probYesFromReserves(m, now) : null;
    return {
      market: t.market.toBase58(),
      question: m ? Buffer.from(m.name).toString("utf8").replace(/\0+$/, "").trim() : t.market.toBase58(),
      symbol: t.symbol,
      strikeUsd: t.strikeUsd,
      expiryTs: t.expiryTs,
      status: t.resolved ? "resolved" : t.expiryTs <= now ? "awaiting resolution" : "live",
      winner: t.winner,
      resolvedPriceUsd: t.resolvedPriceUsd,
      probYes: prob !== null && Number.isFinite(prob) ? prob : null,
      liquidityUsd: m ? tokenAmount(vaults[i]?.data) : null,
    };
  });

  const modRank = { pending: 0, approved: 1, hidden: 2 } as const;
  const communityMarkets: AdminStatus["communityMarkets"] = rawCommunity
    .map((entry, idx) => {
      const a = entry.account;
      const addr = entry.publicKey.toBase58();
      const expiryTs = Number(a.endTs.toString());
      const prob = !a.resolved && BigInt(a.lZero.toString()) > 0n ? probYesFromReserves(a, now) : null;
      const decision = approvals.get(addr);
      const moderation: "pending" | "approved" | "hidden" =
        decision === true ? "approved" : decision === false ? "hidden" : "pending";
      const ws = Number(a.winningSide);
      return {
        market: addr,
        question: Buffer.from(a.name).toString("utf8").replace(/\0+$/, "").trim() || addr,
        creator: a.authority.toBase58(),
        expiryTs,
        probYes: prob !== null && Number.isFinite(prob) ? prob : null,
        liquidityUsd: tokenAmount(vaults[termList.length + idx]?.data),
        moderation,
        marketStatus: a.resolved ? ("resolved" as const) : expiryTs <= now ? ("expired" as const) : ("live" as const),
        winner: a.resolved ? (ws === 1 ? ("yes" as const) : ws === 2 ? ("no" as const) : null) : null,
      };
    })
    .sort((a, b) => modRank[a.moderation] - modRank[b.moderation] || b.expiryTs - a.expiryTs);

  const body: AdminStatus = {
    config: {
      pythApiKey: Boolean(process.env.PYTH_API_KEY),
      keeperKey: keeper !== null,
      cronSecret: Boolean(process.env.CRON_SECRET),
      adminSecret: Boolean(process.env.ADMIN_SECRET),
      faucetAuthority: Boolean(process.env.FAUCET_AUTHORITY_SECRET_KEY),
    },
    keeper: keeper ? { address: keeper.publicKey.toBase58(), sol: keeperSol / 1e9, usdc: keeperUsdc } : null,
    oracle: (Object.entries(prices) as [MarketSymbol, (typeof prices)[MarketSymbol]][]).map(([symbol, p]) => ({
      symbol,
      priceUsd: p.priceUsd,
      ageSecs: now - p.publishTime,
      paused: p.isPaused,
    })),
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
    updatedAt: Date.now(),
  };
  return Response.json(body, { headers: { "Cache-Control": "no-store" } });
}
