import {
  createReadOnlyPmAmmClient,
  DEFAULT_FLICK_PERPS_PROGRAM_ID,
  DEVNET_USDC_MINT,
  getMarketPda,
  PM_AMM_PROGRAM_ID,
  PYTH_FEED_IDS,
} from "@flick/sdk";
import { PublicKey } from "@solana/web3.js";
import { TOKEN_PROGRAM_ID } from "@solana/spl-token";

import type { FeedCard, FeedResponse, MarketSymbol, PerpCard, PredictionCard } from "@/lib/feed-types";
import { PERP_MARKETS } from "@/lib/markets";
import { probYesFromReserves } from "@/lib/prediction-price";
import { fetchResolverTerms, type ResolverTerms } from "@/lib/resolver";
import { fetchHistoricalUsd } from "@/lib/pyth-history";
import { getConnection } from "@/lib/solana";

export const dynamic = "force-dynamic";

const HOUR = 3600;
const DAY = 24 * HOUR;
const SPARKLINE_POINTS = 25;
const MAX_PREDICTIONS = 6;
const FEED_IDS: readonly string[] = Object.values(PYTH_FEED_IDS);
/** SPL token account size; the mint is at offset 0 and the amount (u64 LE) at 64. */
const TOKEN_ACCOUNT_SIZE = 165;

const PERPS_PROGRAM = new PublicKey(
  process.env.NEXT_PUBLIC_FLICK_PERPS_PROGRAM_ID ?? DEFAULT_FLICK_PERPS_PROGRAM_ID.toBase58()
);
const PM_AMM_PROGRAM = new PublicKey(process.env.NEXT_PUBLIC_PM_AMM_PROGRAM_ID ?? PM_AMM_PROGRAM_ID.toBase58());
const USDC_MINT = new PublicKey(process.env.NEXT_PUBLIC_USDC_MINT ?? DEVNET_USDC_MINT.toBase58());
/** Wallets holding a non-zero balance of `mint`. */
async function holderCount(mint: PublicKey): Promise<number> {
  const accounts = await getConnection().getProgramAccounts(TOKEN_PROGRAM_ID, {
    filters: [{ dataSize: TOKEN_ACCOUNT_SIZE }, { memcmp: { offset: 0, bytes: mint.toBase58() } }],
    dataSlice: { offset: 64, length: 8 },
  });
  return accounts.filter(({ account }) => account.data.readBigUInt64LE(0) > 0n).length;
}

/** Share of YES holders among wallets holding either side, or null when nobody holds any. */
async function yesHolderPct(yesMint: PublicKey, noMint: PublicKey): Promise<number | null> {
  const [yes, no] = await Promise.all([holderCount(yesMint), holderCount(noMint)]);
  return yes + no > 0 ? (yes / (yes + no)) * 100 : null;
}

/**
 * Share of long swipes from a `flick_perps` `Market` account, or null before the first swipe.
 * Layout (programs/flick_perps `Market`): 8 discriminator, u16 id, borsh string symbol,
 * [u8;32] feed, 3×u16, 4×u64, i128, i64, then `long_count` and `short_count` (u64 LE).
 */
function longSwipePct(data: Buffer | undefined): number | null {
  if (!data || data.length < 14) return null;
  const offset = 8 + 2 + 4 + data.readUInt32LE(10) + 32 + 3 * 2 + 4 * 8 + 16 + 8;
  if (data.length < offset + 16) return null;
  const long = Number(data.readBigUInt64LE(offset));
  const short = Number(data.readBigUInt64LE(offset + 8));
  return long + short > 0 ? (long / (long + short)) * 100 : null;
}

/** Hourly USD closes for each feed over the last 24h, oldest first. */
type History = Awaited<ReturnType<typeof fetchHistoricalUsd>>[];

function sparklineFor(history: History, symbol: MarketSymbol): number[] {
  const feedId = PYTH_FEED_IDS[symbol];
  return history.flatMap((h) => (h?.[feedId] === undefined ? [] : [h[feedId]]));
}

async function perpCards(now: number): Promise<{ cards: PerpCard[]; history: History }> {
  const lastHour = now - (now % HOUR);
  const times = Array.from({ length: SPARKLINE_POINTS }, (_, i) => lastHour - (SPARKLINE_POINTS - 1 - i) * HOUR);
  // Hourly points never change, so they cache for a day; the rolling 24h base for a minute.
  const [history, open24h, marketInfos] = await Promise.all([
    Promise.all(times.map((t) => fetchHistoricalUsd(FEED_IDS, t, DAY))),
    fetchHistoricalUsd(FEED_IDS, now - (now % 60) - DAY, 60),
    getConnection()
      .getMultipleAccountsInfo(PERP_MARKETS.map(({ marketId }) => getMarketPda(marketId, PERPS_PROGRAM)[0]))
      .catch(() => []),
  ]);

  const cards = PERP_MARKETS.map(({ symbol, marketId }, i): PerpCard => ({
    kind: "perp",
    id: `perp-${symbol}`,
    symbol,
    marketId,
    sparkline: sparklineFor(history, symbol),
    open24hUsd: open24h?.[PYTH_FEED_IDS[symbol]] ?? null,
    sentimentPct: longSwipePct(marketInfos[i]?.data),
  }));
  return { cards, history };
}

/** The perp asset named in a market's question, if any. */
function symbolInName(name: string): MarketSymbol | null {
  return PERP_MARKETS.find(({ symbol }) => new RegExp(`\\b${symbol}\\b`).test(name))?.symbol ?? null;
}

const RANK = new Map(PERP_MARKETS.map(({ symbol }, i) => [symbol, i]));

async function predictions(
  now: number,
  history: Promise<History>
): Promise<{ cards: PredictionCard[]; allFlickMarkets: string[] }> {
  const client = await createReadOnlyPmAmmClient(getConnection(), PM_AMM_PROGRAM, USDC_MINT);
  const [markets, terms] = await Promise.all([
    client.fetchAllMarkets(),
    // Without resolver terms the feed still lists pm-AMM markets, just none as resolver-backed.
    fetchResolverTerms().catch(() => new Map<string, ResolverTerms>()),
  ]);
  const allFlickMarkets = markets.filter((m) => m.account.collateralMint.equals(USDC_MINT)).map((m) => m.publicKey.toBase58());

  type Candidate = { m: (typeof markets)[number]; name: string; symbol: MarketSymbol; expiryTs: number; probYes: number };
  const backed: Candidate[] = [];
  const unbacked = new Map<MarketSymbol, Candidate>();
  for (const m of markets) {
    const a = m.account;
    const term = terms.get(m.publicKey.toBase58());
    const expiryTs = term?.expiryTs ?? Number(a.endTs.toString());
    if (a.resolved || term?.resolved || expiryTs <= now || !a.collateralMint.equals(USDC_MINT)) continue;
    // Markets with no liquidity cannot be priced or traded, so they never show.
    if (BigInt(a.lZero.toString()) === 0n) continue;
    const name = Buffer.from(a.name).toString("utf8").replace(/\0+$/, "").trim();
    const symbol = term ? term.symbol : symbolInName(name);
    const probYes = probYesFromReserves(a, now);
    if (!symbol || !Number.isFinite(probYes)) continue;
    const candidate = { m, name, symbol, expiryTs, probYes };
    if (term) {
      backed.push(candidate);
      continue;
    }
    // A market no resolver settles only shows when its asset has no resolver-backed one; then
    // the deepest (largest L0) of them.
    const current = unbacked.get(symbol);
    if (!current || BigInt(a.lZero.toString()) > BigInt(current.m.account.lZero.toString())) {
      unbacked.set(symbol, candidate);
    }
  }
  const covered = new Set(backed.map(({ symbol }) => symbol));
  const chosen = [...backed, ...[...unbacked.values()].filter(({ symbol }) => !covered.has(symbol))]
    .sort((a, b) => (RANK.get(a.symbol) ?? 0) - (RANK.get(b.symbol) ?? 0) || a.expiryTs - b.expiryTs)
    .slice(0, MAX_PREDICTIONS);

  const [sentiment, hourly] = await Promise.all([
    Promise.all(chosen.map(({ m }) => yesHolderPct(m.account.yesMint, m.account.noMint).catch(() => null))),
    history,
  ]);
  const cards = chosen.map(({ m, name, symbol, expiryTs, probYes }, i): PredictionCard => ({
    kind: "prediction",
    id: `prediction-${m.publicKey.toBase58()}`,
    symbol,
    question: name,
    expiryTs,
    probYes,
    marketPda: m.publicKey.toBase58(),
    sparkline: sparklineFor(hourly, symbol),
    sentimentPct: sentiment[i] ?? null,
  }));
  return { cards, allFlickMarkets };
}

/**
 * The curated card list: each SOL/BTC/ETH perp followed by the live Flick pm-AMM markets about
 * that asset, soonest resolution first.
 * Live perp prices are not included; the client reads them from Pyth on-chain every second.
 */
export async function GET(): Promise<Response> {
  const now = Math.floor(Date.now() / 1000);
  const perpsRead = perpCards(now);
  const [perps, prediction] = await Promise.all([
    perpsRead,
    // A pm-AMM read failure leaves a perps-only feed rather than no feed.
    predictions(
      now,
      perpsRead.then(({ history }) => history)
    ).catch(() => ({ cards: [] as PredictionCard[], allFlickMarkets: [] as string[] })),
  ]);

  const cards: FeedCard[] = perps.cards.flatMap((perp) => [
    perp,
    ...prediction.cards.filter(({ symbol }) => symbol === perp.symbol),
  ]);
  const body: FeedResponse = { cards, predictionMarkets: prediction.allFlickMarkets, updatedAt: Date.now() };
  return Response.json(body, { headers: { "Cache-Control": "no-store" } });
}
