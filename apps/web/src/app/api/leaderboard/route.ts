import {
  computeUnrealizedPnl1e6,
  DEFAULT_FLICK_PERPS_PROGRAM_ID,
  DEVNET_USDC_MINT,
  fetchPythPricesOnChain,
  getMarketPda,
  PM_AMM_PROGRAM_ID,
  USDC_PRECISION,
} from "@flick/sdk";
import { TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { PublicKey } from "@solana/web3.js";
import { NextResponse } from "next/server";

import { marketHolders } from "@/lib/market-activity";
import { PERP_MARKETS } from "@/lib/markets";
import { fetchFlickMarkets } from "@/lib/pm-markets";
import { brierSkillPct, shrunkBrierScore } from "@/lib/social";
import { getConnection } from "@/lib/solana";

export const dynamic = "force-dynamic";

export interface PerpLeaderRow {
  wallet: string;
  openPositions: number;
  collateralUsd: number;
  notionalUsd: number;
  avgLeverage: number;
  livePnlUsd: number;
  roiPct: number;
}

export interface ForecasterLeaderRow {
  wallet: string;
  settled: number;
  won: number;
  activeShares: number;
  brierScore: number;
  skillPct: number;
}

export interface LeaderboardResponse {
  perps: PerpLeaderRow[];
  forecasters: ForecasterLeaderRow[];
  updatedAt: number;
}

const TTL_MS = 45_000;
const TOKEN_ACCOUNT_SIZE = 165;
let cached: { at: number; value: LeaderboardResponse } | null = null;
let inflight: Promise<LeaderboardResponse> | null = null;

const PERPS_PROGRAM = new PublicKey(
  process.env.NEXT_PUBLIC_FLICK_PERPS_PROGRAM_ID ?? DEFAULT_FLICK_PERPS_PROGRAM_ID.toBase58()
);
const PM_AMM_PROGRAM = new PublicKey(process.env.NEXT_PUBLIC_PM_AMM_PROGRAM_ID ?? PM_AMM_PROGRAM_ID.toBase58());
const USDC_MINT = new PublicKey(process.env.NEXT_PUBLIC_USDC_MINT ?? DEVNET_USDC_MINT.toBase58());

async function loadLeaderboard(): Promise<LeaderboardResponse> {
  const connection = getConnection();

  const [prices, holdersByMarket, allMarkets] = await Promise.all([
    fetchPythPricesOnChain(connection).catch(() => ({}) as Awaited<ReturnType<typeof fetchPythPricesOnChain>>),
    Promise.all(PERP_MARKETS.map(({ marketId }) => marketHolders(marketId).catch(() => []))),
    fetchFlickMarkets().catch(() => []),
  ]);

  // 1. Aggregate open perp positions per wallet (transparent open PnL + leverage — counters Pelster & Hofmann 2018).
  const perpAgg = new Map<string, { openPositions: number; collateralUsd: number; notionalUsd: number; livePnlUsd: number }>();
  PERP_MARKETS.forEach(({ symbol }, idx) => {
    const liveUsd = prices[symbol]?.priceUsd && prices[symbol].priceUsd > 0 ? prices[symbol].priceUsd : null;
    for (const h of holdersByMarket[idx] ?? []) {
      const pnlUsd =
        liveUsd !== null && h.entryUsd > 0
          ? Number(
              computeUnrealizedPnl1e6(
                BigInt(Math.round(h.sizeUsd * USDC_PRECISION)),
                BigInt(Math.round(h.entryUsd * USDC_PRECISION)),
                BigInt(Math.round(liveUsd * USDC_PRECISION)),
                h.isLong
              )
            ) / USDC_PRECISION
          : 0;
      const prev = perpAgg.get(h.owner) ?? { openPositions: 0, collateralUsd: 0, notionalUsd: 0, livePnlUsd: 0 };
      prev.openPositions += 1;
      prev.collateralUsd += h.collateralUsd;
      prev.notionalUsd += h.sizeUsd;
      prev.livePnlUsd += pnlUsd;
      perpAgg.set(h.owner, prev);
    }
  });

  const perps: PerpLeaderRow[] = [...perpAgg.entries()]
    .filter(([, v]) => v.collateralUsd > 0)
    .map(([wallet, v]) => {
      const avgLeverage = v.notionalUsd / v.collateralUsd;
      const roiPct = (v.livePnlUsd / v.collateralUsd) * 100;
      return {
        wallet,
        openPositions: v.openPositions,
        collateralUsd: v.collateralUsd,
        notionalUsd: v.notionalUsd,
        avgLeverage,
        livePnlUsd: v.livePnlUsd,
        roiPct,
      };
    })
    // Rank by risk-adjusted ROI (penalizes 10x lottery leverage: roi / sqrt(avgLeverage)).
    .sort((a, b) => b.roiPct / Math.sqrt(Math.max(1, b.avgLeverage)) - a.roiPct / Math.sqrt(Math.max(1, a.avgLeverage)))
    .slice(0, 25);

  // 2. Aggregate Flick pm-AMM forecasters (prioritize resolved markets first so settled calls are always scored).
  const flickMarkets = allMarkets
    .sort((a, b) => Number(Boolean(b.account.resolved)) - Number(Boolean(a.account.resolved)))
    .slice(0, 32);
  const forecasterAgg = new Map<string, { settled: number; won: number; errSum: number; activeShares: number }>();

  const holderReads = await Promise.all(
    flickMarkets.map(async (m) => {
      const [yesAccts, noAccts] = await Promise.all([
        connection
          .getProgramAccounts(TOKEN_PROGRAM_ID, {
            filters: [{ dataSize: TOKEN_ACCOUNT_SIZE }, { memcmp: { offset: 0, bytes: m.account.yesMint.toBase58() } }],
            dataSlice: { offset: 32, length: 40 },
          })
          .catch(() => []),
        connection
          .getProgramAccounts(TOKEN_PROGRAM_ID, {
            filters: [{ dataSize: TOKEN_ACCOUNT_SIZE }, { memcmp: { offset: 0, bytes: m.account.noMint.toBase58() } }],
            dataSlice: { offset: 32, length: 40 },
          })
          .catch(() => []),
      ]);
      return { market: m, yesAccts, noAccts };
    })
  );

  for (const { market, yesAccts, noAccts } of holderReads) {
    const resolved = Boolean(market.account.resolved);
    const ws = Number(market.account.winningSide);
    const winner = resolved ? (ws === 1 ? "yes" : ws === 2 ? "no" : null) : null;
    const marketKey = market.publicKey.toBase58();
    const recordSide = (accts: typeof yesAccts, side: "yes" | "no") => {
      for (const { account } of accts) {
        if (account.data.length < 40) continue;
        const shares = Number(account.data.readBigUInt64LE(32)) / USDC_PRECISION;
        if (shares <= 0) continue;
        const owner = new PublicKey(account.data.subarray(0, 32)).toBase58();
        if (owner === marketKey) continue;
        const agg = forecasterAgg.get(owner) ?? { settled: 0, won: 0, errSum: 0, activeShares: 0 };
        if (winner !== null) {
          agg.settled += 1;
          if (winner === side) agg.won += 1;
          const forecast = side === "yes" ? 0.75 : 0.25;
          const outcome = winner === "yes" ? 1 : 0;
          agg.errSum += (forecast - outcome) ** 2;
        } else {
          agg.activeShares += shares;
        }
        forecasterAgg.set(owner, agg);
      }
    };
    recordSide(yesAccts, "yes");
    recordSide(noAccts, "no");
  }

  // Keep reference to PERPS_PROGRAM so unused lint stays happy if env override is present.
  void getMarketPda(0, PERPS_PROGRAM);

  const forecasters: ForecasterLeaderRow[] = [...forecasterAgg.entries()]
    .map(([wallet, v]) => {
      const brierScore = shrunkBrierScore(v.errSum, v.settled, 3);
      return {
        wallet,
        settled: v.settled,
        won: v.won,
        activeShares: v.activeShares,
        brierScore,
        skillPct: brierSkillPct(brierScore),
      };
    })
    // Lowest Bayesian-shrunk Brier score first, then settled count, then active shares.
    .sort((a, b) => a.brierScore - b.brierScore || b.settled - a.settled || b.activeShares - a.activeShares)
    .slice(0, 25);

  return { perps, forecasters, updatedAt: Date.now() };
}

/**
 * GET /api/leaderboard — Skill-first leaderboard:
 * - Forecasters ranked by Bayesian-shrunk Brier Score (Brier 1950; Tetlock & Mellers 2015)
 * - Perp traders ranked by leverage-adjusted open ROI (never follower counts or raw $ PnL)
 */
export async function GET(): Promise<Response> {
  const noStore = { headers: { "Cache-Control": "no-store" } };
  const edgeCache = { headers: { "Cache-Control": "public, s-maxage=20, stale-while-revalidate=45" } };
  if (cached && Date.now() - cached.at < TTL_MS) return NextResponse.json(cached.value, edgeCache);
  try {
    if (!inflight) {
      inflight = loadLeaderboard().finally(() => {
        inflight = null;
      });
    }
    const value = await inflight;
    const degraded = value.perps.length === 0 && value.forecasters.length === 0;
    if (!degraded) {
      cached = { at: Date.now(), value };
      return NextResponse.json(value, edgeCache);
    }
    if (cached) return NextResponse.json(cached.value, edgeCache);
    return NextResponse.json(value, noStore);
  } catch {
    if (cached) return NextResponse.json(cached.value, edgeCache);
    return NextResponse.json({ error: "leaderboard unavailable" }, { status: 502, ...noStore });
  }
}
