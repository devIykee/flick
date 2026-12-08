import {
  computeUnrealizedPnl1e6,
  createReadOnlyPmAmmClient,
  DEFAULT_FLICK_PERPS_PROGRAM_ID,
  DEVNET_USDC_MINT,
  fetchPythPricesOnChain,
  getMarketPda,
  getPositionPda,
  PM_AMM_PROGRAM_ID,
  USDC_PRECISION,
} from "@flick/sdk";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { PublicKey } from "@solana/web3.js";
import { NextResponse } from "next/server";

import { PERP_MARKETS } from "@/lib/markets";
import { probYesFromReserves } from "@/lib/prediction-price";
import { brierSkillPct, shrunkBrierScore } from "@/lib/social";
import { getConnection } from "@/lib/solana";

export const dynamic = "force-dynamic";

export interface TraderPerpPosition {
  marketId: number;
  symbol: "SOL" | "BTC" | "ETH";
  isLong: boolean;
  collateralUsd: number;
  sizeUsd: number;
  leverage: number;
  entryUsd: number;
  liveUsd: number | null;
  pnlUsd: number | null;
}

export interface TraderPredictionPosition {
  marketPda: string;
  question: string;
  side: "yes" | "no";
  shares: number;
  probYes: number | null;
  resolved: boolean;
  won: boolean | null;
  endTs: number;
}

export interface TraderProfile {
  wallet: string;
  perps: TraderPerpPosition[];
  predictions: TraderPredictionPosition[];
  stats: {
    openCollateralUsd: number;
    openNotionalUsd: number;
    openPnlUsd: number;
    openRoiPct: number | null;
    avgLeverage: number | null;
    settledPredictions: number;
    wonPredictions: number;
    /** Bayesian-shrunk Brier score (lower is better; 0.25 = coin flip; null if <1 settled). */
    brierScore: number | null;
    brierSkillPct: number | null;
  };
  updatedAt: number;
}

const TTL_MS = 20_000;
const MAX_CACHE = 200;
const cache = new Map<string, { at: number; value: TraderProfile }>();
const inflight = new Map<string, Promise<TraderProfile>>();

const PERPS_PROGRAM = new PublicKey(
  process.env.NEXT_PUBLIC_FLICK_PERPS_PROGRAM_ID ?? DEFAULT_FLICK_PERPS_PROGRAM_ID.toBase58()
);
const PM_AMM_PROGRAM = new PublicKey(process.env.NEXT_PUBLIC_PM_AMM_PROGRAM_ID ?? PM_AMM_PROGRAM_ID.toBase58());
const USDC_MINT = new PublicKey(process.env.NEXT_PUBLIC_USDC_MINT ?? DEVNET_USDC_MINT.toBase58());

async function loadTrader(wallet: PublicKey): Promise<TraderProfile> {
  const connection = getConnection();
  const now = Math.floor(Date.now() / 1000);
  const posPdas = PERP_MARKETS.map(({ marketId }) => getPositionPda(getMarketPda(marketId, PERPS_PROGRAM)[0], wallet, PERPS_PROGRAM)[0]);
  const pmClient = await createReadOnlyPmAmmClient(connection, PM_AMM_PROGRAM, USDC_MINT);

  const [posInfos, prices, allMarkets] = await Promise.all([
    connection.getMultipleAccountsInfo(posPdas).catch(() => posPdas.map(() => null)),
    fetchPythPricesOnChain(connection).catch(() => ({}) as Awaited<ReturnType<typeof fetchPythPricesOnChain>>),
    pmClient.fetchAllMarkets().catch(() => []),
  ]);

  const perps: TraderPerpPosition[] = [];
  for (let i = 0; i < PERP_MARKETS.length; i++) {
    const info = posInfos[i];
    if (!info || info.data.length < 98) continue;
    const d = info.data;
    const sizeUsd = Number(d.readBigUInt64LE(81)) / USDC_PRECISION;
    if (sizeUsd <= 0) continue;
    const { marketId, symbol } = PERP_MARKETS[i]!;
    const isLong = d[72] === 1;
    const collateralUsd = Number(d.readBigUInt64LE(73)) / USDC_PRECISION;
    const leverage = d[89] ?? 1;
    const entryUsd = Number(d.readBigUInt64LE(90)) / USDC_PRECISION;
    const liveUsd = prices[symbol]?.priceUsd && prices[symbol].priceUsd > 0 ? prices[symbol].priceUsd : null;
    const pnlUsd =
      liveUsd !== null && entryUsd > 0
        ? Number(
            computeUnrealizedPnl1e6(
              BigInt(Math.round(sizeUsd * USDC_PRECISION)),
              BigInt(Math.round(entryUsd * USDC_PRECISION)),
              BigInt(Math.round(liveUsd * USDC_PRECISION)),
              isLong
            )
          ) / USDC_PRECISION
        : null;
    perps.push({ marketId, symbol, isLong, collateralUsd, sizeUsd, leverage, entryUsd, liveUsd, pnlUsd });
  }

  const flickMarkets = allMarkets.filter((m) => m.account.collateralMint.equals(USDC_MINT));
  const ataKeys: { marketIdx: number; side: "yes" | "no"; ata: PublicKey }[] = [];
  flickMarkets.forEach((m, marketIdx) => {
    ataKeys.push({ marketIdx, side: "yes", ata: getAssociatedTokenAddressSync(m.account.yesMint, wallet) });
    ataKeys.push({ marketIdx, side: "no", ata: getAssociatedTokenAddressSync(m.account.noMint, wallet) });
  });
  const ataInfos: (Awaited<ReturnType<typeof connection.getMultipleAccountsInfo>>[number] | null)[] = [];
  for (let i = 0; i < ataKeys.length; i += 100) {
    const slice = ataKeys.slice(i, i + 100);
    const chunk = await connection.getMultipleAccountsInfo(slice.map((k) => k.ata)).catch(() => slice.map(() => null));
    ataInfos.push(...chunk);
  }

  const predictions: TraderPredictionPosition[] = [];
  let settledPredictions = 0;
  let wonPredictions = 0;
  let brierErrSum = 0;

  for (let i = 0; i < ataKeys.length; i++) {
    const info = ataInfos[i];
    if (!info || info.data.length < 72) continue;
    const shares = Number(info.data.readBigUInt64LE(64)) / USDC_PRECISION;
    if (shares <= 0) continue;
    const { marketIdx, side } = ataKeys[i]!;
    const m = flickMarkets[marketIdx]!;
    const a = m.account;
    const question = Buffer.from(a.name).toString("utf8").replace(/\0+$/, "").trim();
    const probYes = !a.resolved ? probYesFromReserves(a, now) : null;
    const resolved = Boolean(a.resolved);
    const ws = Number(a.winningSide);
    const winner = resolved ? (ws === 1 ? "yes" : ws === 2 ? "no" : null) : null;
    const won = winner !== null ? winner === side : null;
    if (won !== null) {
      settledPredictions++;
      if (won) wonPredictions++;
      // Taking a directional call implies confidence p >= 0.70 on the held side; scored strictly
      // via Brier (p - o)^2 with Bayesian shrinkage toward 0.25.
      const forecast = side === "yes" ? 0.75 : 0.25;
      const outcome = winner === "yes" ? 1 : 0;
      brierErrSum += (forecast - outcome) ** 2;
    }
    predictions.push({
      marketPda: m.publicKey.toBase58(),
      question,
      side,
      shares,
      probYes: probYes !== null && Number.isFinite(probYes) ? probYes : null,
      resolved: a.resolved,
      won,
      endTs: Number(a.endTs.toString()),
    });
  }

  const openCollateralUsd = perps.reduce((s, p) => s + p.collateralUsd, 0);
  const openNotionalUsd = perps.reduce((s, p) => s + p.sizeUsd, 0);
  const openPnlUsd = perps.reduce((s, p) => s + (p.pnlUsd ?? 0), 0);
  const openRoiPct = openCollateralUsd > 0 ? (openPnlUsd / openCollateralUsd) * 100 : null;
  const avgLeverage = openCollateralUsd > 0 ? openNotionalUsd / openCollateralUsd : null;
  const brierScore = settledPredictions > 0 ? shrunkBrierScore(brierErrSum, settledPredictions, 3) : null;

  return {
    wallet: wallet.toBase58(),
    perps,
    predictions: predictions.sort((a, b) => Number(a.resolved) - Number(b.resolved) || b.shares - a.shares),
    stats: {
      openCollateralUsd,
      openNotionalUsd,
      openPnlUsd,
      openRoiPct,
      avgLeverage,
      settledPredictions,
      wonPredictions,
      brierScore,
      brierSkillPct: brierScore !== null ? brierSkillPct(brierScore) : null,
    },
    updatedAt: Date.now(),
  };
}

/**
 * GET /api/trader?wallet=<pubkey> — on-chain profile showing ALL open perp positions (including
 * losers to counter the disposition effect — Pelster & Hofmann 2018; Heimer 2016), live &
 * resolved prediction holdings, and Bayesian-shrunk Brier calibration.
 */
export async function GET(req: Request): Promise<Response> {
  const noStore = { headers: { "Cache-Control": "no-store" } };
  const raw = new URL(req.url).searchParams.get("wallet") ?? "";
  let key: PublicKey;
  try {
    key = new PublicKey(raw);
  } catch {
    return NextResponse.json({ error: "invalid wallet address" }, { status: 400, ...noStore });
  }
  const canonical = key.toBase58();
  const hit = cache.get(canonical);
  if (hit && Date.now() - hit.at < TTL_MS) return NextResponse.json(hit.value, noStore);
  try {
    let p = inflight.get(canonical);
    if (!p) {
      p = loadTrader(key).finally(() => inflight.delete(canonical));
      inflight.set(canonical, p);
    }
    const value = await p;
    if (cache.size >= MAX_CACHE) cache.delete(cache.keys().next().value!);
    cache.set(canonical, { at: Date.now(), value });
    return NextResponse.json(value, noStore);
  } catch {
    if (hit) return NextResponse.json(hit.value, noStore);
    return NextResponse.json({ error: "could not load trader profile" }, { status: 502, ...noStore });
  }
}
