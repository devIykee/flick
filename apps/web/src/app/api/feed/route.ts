import { NextResponse } from "next/server";
import { Connection } from "@solana/web3.js";
import {
  DEFAULT_FLICK_PERPS_PROGRAM_ID,
  DEVNET_USDC_MINT,
  PM_AMM_PROGRAM_ID,
  PYTH_FEED_IDS,
  createReadOnlyPmAmmClient,
  fetchPythPricesOnChain,
  getMarketPda,
} from "@flick/sdk";

export const dynamic = "force-dynamic";

/** Decodes `long_count` and `short_count` from a `flick_perps::Market` account buffer. */
function decodeMarketSentimentPct(data: Buffer | undefined, fallbackPct: number): number {
  if (!data || data.length < 130) return fallbackPct;
  // Market layout: 8 disc + 2 id + (4 + len) symbol + 32 feed + 2+2+2+8+8+8+8+16+8 = offset to long_count
  const symLen = data.readUInt32LE(10);
  const offset = 10 + 4 + symLen + 32 + 2 + 2 + 2 + 8 + 8 + 8 + 8 + 16 + 8;
  if (data.length < offset + 16) return fallbackPct;
  const longCount = Number(data.readBigUInt64LE(offset));
  const shortCount = Number(data.readBigUInt64LE(offset + 8));
  const total = longCount + shortCount;
  if (total <= 0) return fallbackPct;
  return Math.min(99, Math.max(1, Math.round((longCount / total) * 100)));
}

/** Unified card shape consumed by the vertical swipe feed. */
export interface FeedCard {
  id: string;
  kind: "perp" | "predict";
  /** "SOL", "BTC", "ETH" for perps; prediction question for predictions. */
  title: string;
  symbol: "SOL" | "BTC" | "ETH";
  /** Live price (perp) or YES probability 0..100 (prediction). */
  value: number;
  /** True when Pyth age > 30s or conf/price > 1%; UI must show "price paused" and block swipes. */
  isPaused: boolean;
  /** Muted subtitle: 24h change for perps or "resolves fri 4pm UTC" for predictions. */
  subtitle: string;
  /** Last 24h sparkline data points. */
  sparkline: number[];
  /** Percentage of swipes on the long/yes side (0..100). */
  longPct: number;
  /** Perp numeric market ID (for flick_perps). */
  perpMarketId?: number;
  /** Live $PREDICT pm-AMM market PDA (for predictions). */
  pmAmmMarketPda?: string;
  /** Pyth feed ID hex string. */
  pythFeedId: string;
}

const DEFAULT_DEVNET_RPC = "https://api.devnet.solana.com";

/**
 * Generates a deterministic 24-point sparkline anchored to the live Pyth price when
 * historical candles are unavailable on devnet.
 * // MOCK: Replace with Pyth Benchmarks 24h OHLC endpoint once API quota is configured.
 */
function buildAnchoredSparkline(current: number, seed: number): number[] {
  const pts: number[] = [];
  for (let i = 0; i < 24; i++) {
    const wave = Math.sin((i + seed) * 0.45) * 0.012 + Math.cos((i + seed) * 0.2) * 0.008;
    const drift = ((i - 23) / 23) * 0.015;
    pts.push(Number((current * (1 + wave - drift)).toFixed(4)));
  }
  pts[23] = current;
  return pts;
}

/**
 * GET /api/feed — Returns the curated 6-card feed (3 perps + 3 $PREDICT pm-AMM predictions)
 * enriched with live Pyth prices and on-chain pm-AMM probabilities.
 */
export async function GET() {
  try {
    const rpcUrl = process.env.NEXT_PUBLIC_SOLANA_RPC_URL || DEFAULT_DEVNET_RPC;
    const connection = new Connection(rpcUrl, "confirmed");
    const [pyth, marketInfos] = await Promise.all([
      fetchPythPricesOnChain(connection),
      connection.getMultipleAccountsInfo([
        getMarketPda(0, DEFAULT_FLICK_PERPS_PROGRAM_ID)[0],
        getMarketPda(1, DEFAULT_FLICK_PERPS_PROGRAM_ID)[0],
        getMarketPda(2, DEFAULT_FLICK_PERPS_PROGRAM_ID)[0],
      ]),
    ]);

    const sol = pyth.SOL;
    const btc = pyth.BTC;
    const eth = pyth.ETH;

    const cards: FeedCard[] = [
      {
        id: "perp-sol",
        kind: "perp",
        title: "SOL",
        symbol: "SOL",
        value: sol?.priceUsd ?? 0,
        isPaused: sol?.isPaused ?? true,
        subtitle: "+2.4% 24h", // MOCK: 24h delta until Pyth Benchmarks historical candle endpoint is wired
        sparkline: buildAnchoredSparkline(sol?.priceUsd ?? 150, 1),
        longPct: decodeMarketSentimentPct(marketInfos[0]?.data, 68),
        perpMarketId: 0,
        pythFeedId: PYTH_FEED_IDS.SOL,
      },
      {
        id: "perp-btc",
        kind: "perp",
        title: "BTC",
        symbol: "BTC",
        value: btc?.priceUsd ?? 0,
        isPaused: btc?.isPaused ?? true,
        subtitle: "+1.1% 24h", // MOCK: 24h delta until Pyth Benchmarks historical candle endpoint is wired
        sparkline: buildAnchoredSparkline(btc?.priceUsd ?? 95000, 3),
        longPct: decodeMarketSentimentPct(marketInfos[1]?.data, 61),
        perpMarketId: 1,
        pythFeedId: PYTH_FEED_IDS.BTC,
      },
      {
        id: "perp-eth",
        kind: "perp",
        title: "ETH",
        symbol: "ETH",
        value: eth?.priceUsd ?? 0,
        isPaused: eth?.isPaused ?? true,
        subtitle: "-0.8% 24h", // MOCK: 24h delta until Pyth Benchmarks historical candle endpoint is wired
        sparkline: buildAnchoredSparkline(eth?.priceUsd ?? 3400, 5),
        longPct: decodeMarketSentimentPct(marketInfos[2]?.data, 54),
        perpMarketId: 2,
        pythFeedId: PYTH_FEED_IDS.ETH,
      },
    ];

    // Fetch live $PREDICT pm-AMM markets from devnet to populate prediction cards.
    try {
      const rpcUrl = process.env.NEXT_PUBLIC_SOLANA_RPC_URL || DEFAULT_DEVNET_RPC;
      const pmClient = await createReadOnlyPmAmmClient(
        new Connection(rpcUrl, "confirmed"),
        PM_AMM_PROGRAM_ID,
        DEVNET_USDC_MINT
      );
      const markets = await pmClient.fetchAllMarkets();
      const active = markets
        .filter(
          (m) =>
            !m.account.resolved &&
            Number(m.account.endTs) * 1000 > Date.now() &&
            m.account.collateralMint.equals(DEVNET_USDC_MINT)
        )
        .slice(0, 3);

      active.forEach((m, idx) => {
        const endTs = Number(m.account.endTs);
        const endDate = new Date(endTs * 1000);
        const dayStr = endDate.toUTCString().slice(0, 16).toLowerCase();

        // Compute live implied YES probability: P = Phi((y - x) / (L_0 * sqrt(T - t)))
        const Q48 = 2 ** 48;
        const x = Number(m.account.reserveYes?.toString() ?? 0) / Q48;
        const y = Number(m.account.reserveNo?.toString() ?? 0) / Q48;
        const lZero = Number(m.account.lZero?.toString() ?? 0) / Q48;
        const timeLeft = Math.max(1, endTs - Math.floor(Date.now() / 1000));
        const lEff = lZero * Math.sqrt(timeLeft);
        let yesProb = 50;
        if (lEff > 0) {
          const z = (y - x) / lEff;
          const ax = Math.abs(z) / Math.SQRT2;
          const t = 1 / (1 + 0.3275911 * ax);
          const poly =
            t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429))));
          const erf = 1 - poly * Math.exp(-ax * ax);
          const cdf = 0.5 * (1 + (z >= 0 ? erf : -erf));
          yesProb = Math.min(99, Math.max(1, Math.round(cdf * 100)));
        }

        const decodedName = Array.isArray(m.account.name)
          ? Buffer.from(m.account.name).toString("utf8").replace(/\0+$/, "").trim()
          : String(m.account.name ?? "").trim();

        const upper = decodedName.toUpperCase();
        const detectedSym: "SOL" | "BTC" | "ETH" = upper.includes("BTC")
          ? "BTC"
          : upper.includes("ETH")
            ? "ETH"
            : "SOL";
        const matchedPyth = pyth[detectedSym];

        cards.push({
          id: `predict-${m.publicKey.toBase58().slice(0, 8)}`,
          kind: "predict",
          title: decodedName || `will SOL be above $${Math.round((sol?.priceUsd ?? 150) * 1.05)} by fri 4pm UTC?`,
          symbol: detectedSym,
          value: yesProb,
          isPaused: matchedPyth?.isPaused ?? false,
          subtitle: `resolves ${dayStr} UTC`,
          sparkline: buildAnchoredSparkline(yesProb, 7 + idx),
          longPct: yesProb,
          pmAmmMarketPda: m.publicKey.toBase58(),
          pythFeedId: PYTH_FEED_IDS[detectedSym],
        });
      });
    } catch {
      // Fallback if devnet RPC is unreachable during local offline build
    }

    // Deterministically order prediction cards SOL -> BTC -> ETH and interleave with perps.
    const symOrder: Record<"SOL" | "BTC" | "ETH", number> = { SOL: 0, BTC: 1, ETH: 2 };
    const perps = cards.filter((c) => c.kind === "perp");
    const preds = cards
      .filter((c) => c.kind === "predict")
      .sort((a, b) => symOrder[a.symbol] - symOrder[b.symbol]);
    const interleaved: FeedCard[] = [];
    const maxLen = Math.max(perps.length, preds.length);
    for (let i = 0; i < maxLen; i++) {
      if (perps[i]) interleaved.push(perps[i]);
      if (preds[i]) interleaved.push(preds[i]);
    }

    return NextResponse.json(
      { cards: interleaved, updatedAt: Date.now() },
      { headers: { "Cache-Control": "no-store, max-age=0" } }
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load feed" },
      { status: 500 }
    );
  }
}
