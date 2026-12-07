import {
  createReadOnlyPmAmmClient,
  DEFAULT_FLICK_PERPS_PROGRAM_ID,
  DEVNET_USDC_MINT,
  getMarketPda,
  getPoolPda,
  PM_AMM_PROGRAM_ID,
} from "@flick/sdk";
import { TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { PublicKey } from "@solana/web3.js";
import { NextResponse } from "next/server";

import { isCommunityMarketId } from "@/lib/community-markets";
import { fetchMergedCommunityApprovals } from "@/lib/db";
import { mirrorSource } from "@/lib/external-markets";
import { DEFAULT_KEEPER_ADDRESS, keeperKeypair } from "@/lib/keeper";
import { PERP_MARKETS } from "@/lib/markets";
import { decodeMarket, decodePool } from "@/lib/perp-accounts";
import { fetchResolverTerms } from "@/lib/resolver";
import { getConnection } from "@/lib/solana";
import { sportsEventId } from "@/lib/sports";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

const PERPS_PROGRAM = new PublicKey(
  process.env.NEXT_PUBLIC_FLICK_PERPS_PROGRAM_ID ?? DEFAULT_FLICK_PERPS_PROGRAM_ID.toBase58()
);
const PM_AMM_PROGRAM = new PublicKey(process.env.NEXT_PUBLIC_PM_AMM_PROGRAM_ID ?? PM_AMM_PROGRAM_ID.toBase58());
const USDC_MINT = new PublicKey(process.env.NEXT_PUBLIC_USDC_MINT ?? DEVNET_USDC_MINT.toBase58());

const TOKEN_ACCOUNT_SIZE = 165;
const TTL_MS = 60_000;

export interface FlickStatsResponse {
  cluster: "devnet";
  pmAmm: {
    programId: string;
    totalMarkets: number;
    activeMarkets: number;
    resolvedMarkets: number;
    breakdown: {
      pythTrustless: number;
      sports: number;
      worldMirrors: number;
      communityTotal: number;
      communityApproved: number;
    };
    totalVaultLiquidityUsd: number;
    uniqueOutcomeHolders: number;
    uniqueCommunityCreators: number;
    observedMarketTransactions: number;
    swapFeeBps: number;
    creatorFeeShareBps: number;
  };
  perps: {
    programId: string;
    poolTvlUsd: number | null;
    cumulativeFeesUsd: number | null;
    totalOpenSwipes: number;
    totalOpenInterestUsd: number;
  };
  updatedAt: number;
}

let cached: { at: number; value: FlickStatsResponse } | null = null;
let inflight: Promise<FlickStatsResponse> | null = null;

async function holderWallets(mint: PublicKey): Promise<string[]> {
  try {
    const accounts = await getConnection().getProgramAccounts(TOKEN_PROGRAM_ID, {
      filters: [{ dataSize: TOKEN_ACCOUNT_SIZE }, { memcmp: { offset: 0, bytes: mint.toBase58() } }],
      dataSlice: { offset: 32, length: 40 }, // owner (32..64) + amount u64 LE (64..72)
    });
    const out: string[] = [];
    for (const { account } of accounts) {
      if (account.data.length >= 40 && account.data.readBigUInt64LE(32) > 0n) {
        out.push(new PublicKey(account.data.subarray(0, 32)).toBase58());
      }
    }
    return out;
  } catch {
    return [];
  }
}

async function computeStats(): Promise<FlickStatsResponse> {
  const connection = getConnection();
  const now = Math.floor(Date.now() / 1000);
  const keeper = keeperKeypair()?.publicKey ?? new PublicKey(process.env.KEEPER_ADDRESS ?? DEFAULT_KEEPER_ADDRESS);
  const pmClient = await createReadOnlyPmAmmClient(connection, PM_AMM_PROGRAM, USDC_MINT);

  const perpMarketPdas = PERP_MARKETS.map(({ marketId }) => getMarketPda(marketId, PERPS_PROGRAM)[0]);
  const [allMarkets, resolverTerms, approvals, perpInfos] = await Promise.all([
    pmClient.fetchAllMarkets().catch(() => []),
    fetchResolverTerms().catch(() => new Map()),
    fetchMergedCommunityApprovals(connection, keeper).catch(() => new Map<string, boolean>()),
    connection.getMultipleAccountsInfo([getPoolPda(PERPS_PROGRAM)[0], ...perpMarketPdas]).catch(() => []),
  ]);

  const flickMarkets = allMarkets.filter((m) => m.account.collateralMint.equals(USDC_MINT));

  let activeMarkets = 0;
  let resolvedMarkets = 0;
  let pythTrustless = 0;
  let sports = 0;
  let worldMirrors = 0;
  let communityTotal = 0;
  let communityApproved = 0;
  const communityCreators = new Set<string>();

  for (const m of flickMarkets) {
    const a = m.account;
    const addr = m.publicKey.toBase58();
    const id = BigInt(a.marketId.toString());
    const endTs = Number(a.endTs.toString());
    const term = resolverTerms.get(addr);
    const isResolved = Boolean(a.resolved || term?.resolved);
    if (isResolved) resolvedMarkets += 1;
    else if (endTs > now && BigInt(a.lZero.toString()) > 0n) activeMarkets += 1;

    if (isCommunityMarketId(id)) {
      communityTotal += 1;
      communityCreators.add(a.authority.toBase58());
      if (approvals.get(addr) === true) communityApproved += 1;
    } else if (mirrorSource(id) !== null) {
      worldMirrors += 1;
    } else if (sportsEventId(id) !== null) {
      sports += 1;
    } else if (term) {
      pythTrustless += 1;
    }
  }

  // Sum live USDC collateral held in all Flick pm-AMM market vaults in chunks of 100.
  let totalVaultLiquidityUsd = 0;
  for (let i = 0; i < flickMarkets.length; i += 100) {
    const slice = flickMarkets.slice(i, i + 100);
    const infos = await connection.getMultipleAccountsInfo(slice.map((m) => m.account.vault)).catch(() => []);
    for (const info of infos) {
      if (info && info.data.length >= 72) {
        totalVaultLiquidityUsd += Number(info.data.readBigUInt64LE(64)) / 1e6;
      }
    }
  }

  // Sample up to 36 seeded Flick markets (community + active + resolved) for real on-chain holders & tx counts.
  const sampled = flickMarkets
    .filter((m) => BigInt(m.account.lZero.toString()) > 0n)
    .slice(0, 36);

  const uniqueHolders = new Set<string>();
  let observedMarketTransactions = 0;
  const marketActivity = await Promise.all(
    sampled.map(async (m) => {
      const [yesOwners, noOwners, sigs] = await Promise.all([
        holderWallets(m.account.yesMint),
        holderWallets(m.account.noMint),
        connection.getSignaturesForAddress(m.publicKey, { limit: 100 }).catch(() => []),
      ]);
      return { yesOwners, noOwners, txCount: sigs.filter((s) => s.err === null).length };
    })
  );
  for (const row of marketActivity) {
    for (const w of row.yesOwners) uniqueHolders.add(w);
    for (const w of row.noOwners) uniqueHolders.add(w);
    observedMarketTransactions += row.txCount;
  }

  const pool = perpInfos[0] ? decodePool(perpInfos[0].data) : null;
  let totalOpenSwipes = 0;
  let totalOpenInterestUsd = 0;
  for (let i = 0; i < PERP_MARKETS.length; i++) {
    const m = perpInfos[1 + i] ? decodeMarket(perpInfos[1 + i]!.data) : null;
    if (!m) continue;
    totalOpenSwipes += m.longCount + m.shortCount;
    totalOpenInterestUsd += m.longOiUsd + m.shortOiUsd;
  }

  return {
    cluster: "devnet",
    pmAmm: {
      programId: PM_AMM_PROGRAM.toBase58(),
      totalMarkets: flickMarkets.length,
      activeMarkets,
      resolvedMarkets,
      breakdown: {
        pythTrustless,
        sports,
        worldMirrors,
        communityTotal,
        communityApproved,
      },
      totalVaultLiquidityUsd: Math.round(totalVaultLiquidityUsd * 100) / 100,
      uniqueOutcomeHolders: uniqueHolders.size,
      uniqueCommunityCreators: communityCreators.size,
      observedMarketTransactions,
      swapFeeBps: 200,
      creatorFeeShareBps: 100,
    },
    perps: {
      programId: PERPS_PROGRAM.toBase58(),
      poolTvlUsd: pool?.tvlUsd ?? null,
      cumulativeFeesUsd: pool?.cumulativeFeesUsd ?? null,
      totalOpenSwipes,
      totalOpenInterestUsd: Math.round(totalOpenInterestUsd * 100) / 100,
    },
    updatedAt: Date.now(),
  };
}

/**
 * `GET /api/stats` — Verifiable on-chain Flick traction metrics across `$PREDICT` pm-AMM and
 * `flick_perps` on Solana devnet (60 s cache, coalesced reads).
 */
export async function GET(): Promise<Response> {
  if (cached && Date.now() - cached.at < TTL_MS) {
    return NextResponse.json(cached.value, { headers: { "Cache-Control": "no-store" } });
  }
  try {
    if (!inflight) {
      inflight = computeStats().finally(() => {
        inflight = null;
      });
    }
    const value = await inflight;
    const degraded = value.pmAmm.totalMarkets === 0 && value.perps.poolTvlUsd === null;
    if (!degraded) {
      cached = { at: Date.now(), value };
    } else if (cached) {
      return NextResponse.json(cached.value, { headers: { "Cache-Control": "no-store" } });
    }
    return NextResponse.json(value, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    if (cached) return NextResponse.json(cached.value, { headers: { "Cache-Control": "no-store" } });
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "failed to read on-chain stats" },
      { status: 502, headers: { "Cache-Control": "no-store" } }
    );
  }
}
