import {
  createReadOnlyPmAmmClient,
  DEFAULT_FLICK_PERPS_PROGRAM_ID,
  DEVNET_USDC_MINT,
  getMarketPda,
  getMarketRiskPda,
  getPoolPda,
  PM_AMM_PROGRAM_ID,
} from "@flick/sdk";
import { PublicKey } from "@solana/web3.js";
import { after } from "next/server";
import { TOKEN_PROGRAM_ID } from "@solana/spl-token";

import { ASSET_SYMBOLS, ASSETS, type AssetSymbol } from "@/lib/assets";
import { isCommunityMarketId } from "@/lib/community-markets";
import { fetchMergedCommunityApprovals } from "@/lib/db";
import { keeperKeypair } from "@/lib/keeper";
import { ambientKeeperRound } from "@/lib/keeper-round";
import { type ExternalSource, lookupExternal, mirrorSource, splitMirrorName } from "@/lib/external-markets";
import { eventMedia, lookupEvent, sportsEventId } from "@/lib/sports";
import { bestGap, pantaQuote, polymarketHomeWin, worldQuote, type VenueQuote } from "@/lib/venues";
import type { EventInfo, FeedCard, FeedResponse, PerpCard, PredictionCard } from "@/lib/feed-types";
import { PERP_MARKETS } from "@/lib/markets";
import { decodeMarket, decodePool, decodeRisk, fundingRatePerHour, oiCapBps } from "@/lib/perp-accounts";
import { probYesFromReserves } from "@/lib/prediction-price";
import { fetchResolverTerms, type ResolverTerms } from "@/lib/resolver";
import { fetchHistoricalUsd } from "@/lib/pyth-history";
import { getConnection } from "@/lib/solana";

export const dynamic = "force-dynamic";
/** Leaves room for a background keeper round after the response (`ambientKeeperRound`). */
export const maxDuration = 60;

const HOUR = 3600;
const DAY = 24 * HOUR;
const SPARKLINE_POINTS = 25;
const MAX_PREDICTIONS = 40;
/** Sports markets per feed; each costs a few cached TheSportsDB lookups. */
const MAX_SPORTS = 12;
/** Mirrored real-world markets per feed. */
const MAX_MIRRORS = 40;
/** Mirrored cards per source and category, so one busy topic never floods the feed. */
const MIRRORS_PER_CATEGORY = 5;
/** Approved user-created custom question markets per feed. */
const MAX_COMMUNITY = 20;
/** The production keeper (public key), whose sports and world markets the feed lists. */
const DEFAULT_KEEPER_ADDRESS = "5MBpd9sxTziAYRGJPEkoK82jAQnZNDyF9zaFzLxi7hvp";
/** History for every listed asset: perps and prediction underlyings share one Hermes call per hour. */
const FEED_IDS: readonly string[] = ASSET_SYMBOLS.map((s) => ASSETS[s].feedId);
/** SPL token account size; the mint is at offset 0 and the amount (u64 LE) at 64. */
const TOKEN_ACCOUNT_SIZE = 165;
/** `MAX_LEVERAGE` and `MIN_COLLATERAL` in `programs/flick_perps/src/math.rs`. */
const MAX_LEVERAGE = 10;
const MIN_COLLATERAL_USD = 1;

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

/** Wallets holding each side, or nulls when the read fails. */
async function holders(yesMint: PublicKey, noMint: PublicKey): Promise<{ yes: number | null; no: number | null }> {
  const [yes, no] = await Promise.all([holderCount(yesMint).catch(() => null), holderCount(noMint).catch(() => null)]);
  return { yes, no };
}

/** Last 25 hourly closes and the price 24h ago from Coinbase's public candles, or null. */
async function coinbaseHourly(symbol: string): Promise<{ closes: number[]; open24h: number | null } | null> {
  try {
    const res = await fetch(`https://api.exchange.coinbase.com/products/${symbol}-USD/candles?granularity=3600`, {
      headers: { "User-Agent": "flick" },
      next: { revalidate: 300 },
    });
    if (!res.ok) return null;
    // Rows are [time, low, high, open, close, volume], newest first.
    const rows = ((await res.json()) as number[][]).slice(0, SPARKLINE_POINTS).reverse();
    const closes = rows.map((r) => r[4]!).filter((v) => v > 0);
    return closes.length > 1 ? { closes, open24h: rows[0]?.[3] ?? null } : null;
  } catch {
    return null;
  }
}

/** Hourly USD closes for each feed over the last 24h, oldest first. */
type History = Awaited<ReturnType<typeof fetchHistoricalUsd>>[];

function sparklineFor(history: History, symbol: AssetSymbol): number[] {
  const feedId = ASSETS[symbol].feedId;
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
      .getMultipleAccountsInfo([
        getPoolPda(PERPS_PROGRAM)[0],
        ...PERP_MARKETS.map(({ marketId }) => getMarketPda(marketId, PERPS_PROGRAM)[0]),
        ...PERP_MARKETS.map(({ marketId }) => getMarketRiskPda(getMarketPda(marketId, PERPS_PROGRAM)[0], PERPS_PROGRAM)[0]),
      ])
      .catch(() => []),
  ]);
  const pool = marketInfos[0] ? decodePool(marketInfos[0].data) : null;
  const n = PERP_MARKETS.length;

  // Without Pyth history (no PYTH_API_KEY), draw the line from Coinbase's public hourly candles
  // instead of leaving the card without a chart.
  const fallback = await Promise.all(
    PERP_MARKETS.map(({ symbol }) => (sparklineFor(history, symbol).length > 1 ? Promise.resolve(null) : coinbaseHourly(symbol)))
  );
  const cards = PERP_MARKETS.map(({ symbol, marketId }, i): PerpCard => {
    const market = marketInfos[1 + i] ? decodeMarket(marketInfos[1 + i]!.data) : null;
    const risk = marketInfos[1 + n + i] ? decodeRisk(marketInfos[1 + n + i]!.data) : null;
    const swipes = market ? market.longCount + market.shortCount : 0;
    return {
      kind: "perp",
      id: `perp-${symbol}`,
      symbol,
      marketId,
      sparkline: fallback[i]?.closes ?? sparklineFor(history, symbol),
      open24hUsd: open24h?.[ASSETS[symbol].feedId] ?? fallback[i]?.open24h ?? null,
      sentimentPct: market && swipes > 0 ? (market.longCount / swipes) * 100 : null,
      stats:
        market && pool
          ? {
              feeBps: pool.feeBps,
              maintenanceMarginBps: market.maintenanceMarginBps,
              maxLeverage: MAX_LEVERAGE,
              minCollateralUsd: MIN_COLLATERAL_USD,
              longOiUsd: market.longOiUsd,
              shortOiUsd: market.shortOiUsd,
              oiCapUsd: (pool.tvlUsd * oiCapBps(market, risk)) / 10_000,
              fundingPerHour: fundingRatePerHour(market),
              poolTvlUsd: pool.tvlUsd,
              paused: market.paused,
            }
          : null,
    };
  });
  return { cards, history };
}

/** The listed asset named in a market's question, if any. */
function symbolInName(name: string): AssetSymbol | null {
  return ASSET_SYMBOLS.find((symbol) => new RegExp(`\\b${symbol}\\b`).test(name)) ?? null;
}

const RANK = new Map(ASSET_SYMBOLS.map((symbol, i) => [symbol, i]));

async function predictions(
  now: number,
  history: Promise<History>,
  includePda: string | null
): Promise<{ cards: PredictionCard[]; allFlickMarkets: string[] }> {
  const client = await createReadOnlyPmAmmClient(getConnection(), PM_AMM_PROGRAM, USDC_MINT);
  // The keeper's address is public; the secret is only needed to sign, so production lists
  // keeper-made sports/world markets and reads keeper-signed community approvals even without the key.
  const keeper = keeperKeypair()?.publicKey ?? new PublicKey(process.env.KEEPER_ADDRESS ?? DEFAULT_KEEPER_ADDRESS);
  const [markets, terms, approvals] = await Promise.all([
    client.fetchAllMarkets(),
    // Without resolver terms the feed still lists pm-AMM markets, just none as resolver-backed.
    fetchResolverTerms().catch(() => new Map<string, ResolverTerms>()),
    fetchMergedCommunityApprovals(getConnection(), keeper).catch(() => new Map<string, boolean>()),
  ]);
  const allFlickMarkets = markets.filter((m) => m.account.collateralMint.equals(USDC_MINT)).map((m) => m.publicKey.toBase58());

  type Candidate = {
    m: (typeof markets)[number];
    name: string;
    symbol: AssetSymbol;
    expiryTs: number;
    probYes: number;
    term: ResolverTerms | undefined;
  };
  const backed: Candidate[] = [];
  const mirrorCandidatesSeen: { m: (typeof markets)[number]; name: string; expiryTs: number; probYes: number; from: { source: ExternalSource; key: string } }[] = [];
  const sportsCandidates: { m: (typeof markets)[number]; name: string; expiryTs: number; probYes: number; idEvent: string }[] = [];
  const communityCandidates: { m: (typeof markets)[number]; name: string; expiryTs: number; probYes: number; pendingReview: boolean }[] = [];
  const unbacked = new Map<AssetSymbol, Candidate>();
  for (const m of markets) {
    const a = m.account;
    const addr = m.publicKey.toBase58();
    const term = terms.get(addr);
    const expiryTs = term?.expiryTs ?? Number(a.endTs.toString());
    if (a.resolved || term?.resolved || expiryTs <= now || !a.collateralMint.equals(USDC_MINT)) continue;
    // Markets with no liquidity cannot be priced or traded, so they never show.
    if (BigInt(a.lZero.toString()) === 0n) continue;
    const name = Buffer.from(a.name).toString("utf8").replace(/\0+$/, "").trim();
    const marketId = BigInt(a.marketId.toString());
    // Mode B: user-created custom question markets (5_000_000_000..5_999_999_999).
    // Only join the public feed once approved in /admin (SPL Memo signed by keeper).
    // Pending markets can still be opened via direct share link (`?include=<pda>`), while
    // explicitly hidden/rejected markets (`false`) are blocked everywhere.
    if (isCommunityMarketId(marketId)) {
      const decision = approvals.get(addr);
      const isDirectPending = decision === undefined && includePda === addr;
      if (decision === true || isDirectPending) {
        const probYes = probYesFromReserves(a, now);
        if (Number.isFinite(probYes) && name.length > 0) {
          communityCandidates.push({ m, name, expiryTs, probYes, pendingReview: decision !== true });
        }
      }
      continue;
    }
    // Sports markets: our keeper's, with an id derived from a TheSportsDB event (lib/sports.ts).
    const from = mirrorSource(marketId);
    if (from !== null) {
      if (a.authority.equals(keeper)) {
        const probYes = probYesFromReserves(a, now);
        if (Number.isFinite(probYes)) mirrorCandidatesSeen.push({ m, name, expiryTs, probYes, from });
      }
      continue;
    }
    const idEvent = sportsEventId(marketId);
    if (idEvent !== null) {
      if (a.authority.equals(keeper)) {
        const probYes = probYesFromReserves(a, now);
        if (Number.isFinite(probYes)) sportsCandidates.push({ m, name, expiryTs, probYes, idEvent });
      }
      continue;
    }
    const symbol = term ? term.symbol : symbolInName(name);
    const probYes = probYesFromReserves(a, now);
    if (!symbol || !Number.isFinite(probYes)) continue;
    const candidate = { m, name, symbol, expiryTs, probYes, term };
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
  const sports = sportsCandidates.slice(0, MAX_SPORTS);
  const chosen = [...backed, ...[...unbacked.values()].filter(({ symbol }) => !covered.has(symbol))]
    .sort((a, b) => (RANK.get(a.symbol) ?? 0) - (RANK.get(b.symbol) ?? 0) || a.expiryTs - b.expiryTs)
    .slice(0, MAX_PREDICTIONS);
  const chosenCommunity = communityCandidates
    .sort((a, b) => Number(b.pendingReview) - Number(a.pendingReview) || a.expiryTs - b.expiryTs)
    .slice(0, MAX_COMMUNITY);

  const [held, vaults, hourly, communityHeld, communityVaults] = await Promise.all([
    Promise.all(chosen.map(({ m }) => holders(m.account.yesMint, m.account.noMint))),
    getConnection()
      .getMultipleAccountsInfo(chosen.map(({ m }) => m.account.vault))
      .catch(() => chosen.map(() => null)),
    history,
    Promise.all(chosenCommunity.map(({ m }) => holders(m.account.yesMint, m.account.noMint))),
    chosenCommunity.length > 0
      ? getConnection()
          .getMultipleAccountsInfo(chosenCommunity.map(({ m }) => m.account.vault))
          .catch(() => chosenCommunity.map(() => null))
      : Promise.resolve([]),
  ]);
  // Assets without Pyth history (no PYTH_API_KEY) fall back to Coinbase hourly closes, one
  // cached request per asset.
  const assetsNeedingFallback = [...new Set(chosen.map(({ symbol }) => symbol))].filter(
    (sym) => sparklineFor(hourly, sym).length < 2
  );
  const fallbackLines = new Map(
    await Promise.all(assetsNeedingFallback.map(async (sym) => [sym, (await coinbaseHourly(sym))?.closes ?? []] as const))
  );
  const cards = chosen.map(({ m, name, symbol, expiryTs, probYes, term }, i): PredictionCard => {
    const { yes, no } = held[i] ?? { yes: null, no: null };
    const vault = vaults[i];
    return {
    kind: "prediction",
    id: `prediction-${m.publicKey.toBase58()}`,
    symbol,
    event: null,
    external: null,
    venues: [],
    gap: null,
    question: name,
    expiryTs,
    probYes,
    marketPda: m.publicKey.toBase58(),
    sparkline: fallbackLines.get(symbol) ?? sparklineFor(hourly, symbol),
    sentimentPct: yes !== null && no !== null && yes + no > 0 ? (yes / (yes + no)) * 100 : null,
    strikeUsd: term?.strikeUsd ?? null,
    resolverBacked: term !== undefined,
    liquidityUsd: vault && vault.data.length >= 72 ? Number(vault.data.readBigUInt64LE(64)) / 1e6 : null,
    yesHolders: yes,
    noHolders: no,
    };
  });
  const communityCards = chosenCommunity.map(({ m, name, expiryTs, probYes, pendingReview }, i): PredictionCard => {
    const { yes, no } = communityHeld[i] ?? { yes: null, no: null };
    const vault = communityVaults[i];
    return {
      kind: "prediction",
      id: `prediction-${m.publicKey.toBase58()}`,
      symbol: null,
      event: null,
      external: null,
      venues: [],
      gap: null,
      question: name,
      expiryTs,
      probYes,
      marketPda: m.publicKey.toBase58(),
      sparkline: [],
      sentimentPct: yes !== null && no !== null && yes + no > 0 ? (yes / (yes + no)) * 100 : null,
      strikeUsd: null,
      resolverBacked: false,
      liquidityUsd: vault && vault.data.length >= 72 ? Number(vault.data.readBigUInt64LE(64)) / 1e6 : null,
      yesHolders: yes,
      noHolders: no,
      creator: m.account.authority.toBase58(),
      community: true,
      pendingReview,
    };
  });
  const [sportsCards, worldCards] = await Promise.all([
    Promise.all(sports.map((c) => sportsCard(c).catch(() => null))),
    Promise.all(pickMirrors(mirrorCandidatesSeen).map((c) => mirrorCard(c).catch(() => null))),
  ]);
  return {
    cards: [...cards, ...communityCards, ...[...sportsCards, ...worldCards].filter((c): c is PredictionCard => c !== null)],
    allFlickMarkets,
  };
}

/** Up to MIRRORS_PER_CATEGORY per source and category, soonest to close first, MAX_MIRRORS in all. */
function pickMirrors<T extends { name: string; expiryTs: number; from: { source: string } }>(seen: readonly T[]): T[] {
  const perCategory = new Map<string, number>();
  const out: T[] = [];
  for (const c of [...seen].sort((a, b) => a.expiryTs - b.expiryTs)) {
    const key = `${c.from.source}:${splitMirrorName(c.name).category}`;
    const n = perCategory.get(key) ?? 0;
    if (n >= MIRRORS_PER_CATEGORY) continue;
    perCategory.set(key, n + 1);
    out.push(c);
    if (out.length >= MAX_MIRRORS) break;
  }
  return out;
}

/** A mirrored real-world question as a card: the source's wording, image and live odds. */
async function mirrorCard(c: {
  m: { publicKey: PublicKey; account: { yesMint: PublicKey; noMint: PublicKey; vault: PublicKey } };
  name: string;
  expiryTs: number;
  probYes: number;
  from: { source: ExternalSource; key: string };
}): Promise<PredictionCard | null> {
  const { question, category } = splitMirrorName(c.name);
  const [src, world, panta, held, vault] = await Promise.all([
    lookupExternal(c.from.source, c.from.key, category),
    // A World mirror already carries World's price.
    c.from.source === "world" ? Promise.resolve(null) : worldQuote(question),
    // A Panta mirror already carries Panta's price.
    c.from.source === "panta" ? Promise.resolve(null) : pantaQuote(question),
    holders(c.m.account.yesMint, c.m.account.noMint),
    getConnection().getAccountInfo(c.m.account.vault).catch(() => null),
  ]);
  const mirrorVenues = [
    src && !src.closed && Number.isFinite(src.yes) ? ({ venue: c.from.source, yes: src.yes, url: src.url } as VenueQuote) : null,
    world,
    panta,
  ].filter((q): q is VenueQuote => q !== null);
  return {
    kind: "prediction",
    id: `prediction-${c.m.publicKey.toBase58()}`,
    symbol: null,
    event: null,
    venues: mirrorVenues,
    gap: bestGap([{ venue: "flick", yes: c.probYes, url: "" }, ...mirrorVenues]),
    external: {
      source: c.from.source,
      category,
      question: src?.question ?? question,
      sourceYes: src && !src.closed ? src.yes : null,
      image: src?.image ?? null,
      url: src?.url ?? (c.from.source === "panta" ? "https://panta.market" : c.from.source === "world" ? "https://world.xyz" : "https://polymarket.com"),
      historyToken: src?.historyToken ?? null,
    },
    question: src?.question ?? question,
    expiryTs: c.expiryTs,
    probYes: c.probYes,
    marketPda: c.m.publicKey.toBase58(),
    sparkline: [],
    sentimentPct: held.yes !== null && held.no !== null && held.yes + held.no > 0 ? (held.yes / (held.yes + held.no)) * 100 : null,
    strikeUsd: null,
    resolverBacked: false,
    liquidityUsd: vault && vault.data.length >= 72 ? Number(vault.data.readBigUInt64LE(64)) / 1e6 : null,
    yesHolders: held.yes,
    noHolders: held.no,
  };
}

/** A football / basketball market as a card: the fixture, badges, highlights, TV and World odds. */
async function sportsCard(c: {
  m: { publicKey: PublicKey; account: { yesMint: PublicKey; noMint: PublicKey; vault: PublicKey } };
  name: string;
  expiryTs: number;
  probYes: number;
  idEvent: string;
}): Promise<PredictionCard | null> {
  const fixture = await lookupEvent(c.idEvent);
  if (!fixture) return null;
  const [media, poly, world, panta, held, vault] = await Promise.all([
    eventMedia(fixture),
    polymarketHomeWin(fixture.home, fixture.away, fixture.kickoffTs),
    worldQuote(c.name, fixture.home),
    pantaQuote(c.name),
    holders(c.m.account.yesMint, c.m.account.noMint),
    getConnection().getAccountInfo(c.m.account.vault).catch(() => null),
  ]);
  const event: EventInfo = {
    sport: fixture.sport,
    league: fixture.league,
    home: fixture.home,
    away: fixture.away,
    kickoffTs: fixture.kickoffTs,
    venue: fixture.venue,
    ...media,
    world: world ? { yes: world.yes, url: world.url } : null,
  };
  const venues = [poly, world, panta].filter((q): q is VenueQuote => q !== null);
  return {
    kind: "prediction",
    id: `prediction-${c.m.publicKey.toBase58()}`,
    symbol: null,
    event,
    external: null,
    venues,
    gap: bestGap([{ venue: "flick", yes: c.probYes, url: "" }, ...venues]),
    question: c.name,
    expiryTs: c.expiryTs,
    probYes: c.probYes,
    marketPda: c.m.publicKey.toBase58(),
    sparkline: [],
    sentimentPct: held.yes !== null && held.no !== null && held.yes + held.no > 0 ? (held.yes / (held.yes + held.no)) * 100 : null,
    strikeUsd: null,
    resolverBacked: false,
    liquidityUsd: vault && vault.data.length >= 72 ? Number(vault.data.readBigUInt64LE(64)) / 1e6 : null,
    yesHolders: held.yes,
    noHolders: held.no,
  };
}

/**
 * The card inventory: each SOL/BTC/ETH perp followed by the live Flick pm-AMM markets about
 * that asset, then markets on every other listed Pyth asset (`lib/assets.ts`), soonest first.
 * Live perp prices are not included; the client reads them from Pyth on-chain every second.
 */
/**
 * Fast single-market lookup used only when a visitor opens a direct share link (`?include=<pda>`)
 * to a newly created market (Pyth or pending Community question) not yet present in the shared
 * cached public feed. Explicitly hidden/rejected community markets (`approved === false`) are
 * always refused.
 */
async function fetchIncludedCard(pda: string, now: number): Promise<PredictionCard | null> {
  let marketKey: PublicKey;
  try {
    marketKey = new PublicKey(pda);
  } catch {
    return null;
  }
  const connection = getConnection();
  const keeper = keeperKeypair()?.publicKey ?? new PublicKey(process.env.KEEPER_ADDRESS ?? DEFAULT_KEEPER_ADDRESS);
  const client = await createReadOnlyPmAmmClient(connection, PM_AMM_PROGRAM, USDC_MINT);
  const [m, approvals, terms] = await Promise.all([
    client.fetchMarket(marketKey).catch(() => null),
    fetchMergedCommunityApprovals(connection, keeper).catch(() => new Map<string, boolean>()),
    fetchResolverTerms().catch(() => new Map<string, ResolverTerms>()),
  ]);
  if (!m || m.resolved || !m.collateralMint.equals(USDC_MINT)) return null;
  const term = terms.get(pda);
  const expiryTs = term?.expiryTs ?? Number(m.endTs.toString());
  if (term?.resolved || expiryTs <= now || BigInt(m.lZero.toString()) === 0n) return null;

  const marketId = BigInt(m.marketId.toString());
  const community = isCommunityMarketId(marketId);
  if (community && approvals.get(pda) === false) return null;

  const name = Buffer.from(m.name).toString("utf8").replace(/\0+$/, "").trim();
  const probYes = probYesFromReserves(m, now);
  if (!name || !Number.isFinite(probYes)) return null;

  const [held, vault] = await Promise.all([
    holders(m.yesMint, m.noMint),
    connection.getAccountInfo(m.vault).catch(() => null),
  ]);
  const symbol = term ? term.symbol : community ? null : symbolInName(name);
  return {
    kind: "prediction",
    id: `prediction-${pda}`,
    symbol,
    event: null,
    external: null,
    venues: [],
    gap: null,
    question: name,
    expiryTs,
    probYes,
    marketPda: pda,
    sparkline: [],
    sentimentPct: held.yes !== null && held.no !== null && held.yes + held.no > 0 ? (held.yes / (held.yes + held.no)) * 100 : null,
    strikeUsd: term?.strikeUsd ?? null,
    resolverBacked: term !== undefined,
    liquidityUsd: vault && vault.data.length >= 72 ? Number(vault.data.readBigUInt64LE(64)) / 1e6 : null,
    yesHolders: held.yes,
    noHolders: held.no,
    creator: community ? m.authority.toBase58() : undefined,
    community: community || undefined,
    pendingReview: community ? approvals.get(pda) !== true : undefined,
  };
}

/**
 * The feed is the same for every visitor (positions are read separately, client-side), and
 * building it takes several seconds of chain and partner reads. So one build is shared: kept in
 * memory for FEED_TTL_MS, with concurrent requests waiting on the same build, and served with
 * `s-maxage` so Vercel's edge answers most requests without running the function at all.
 */
const FEED_TTL_MS = 20_000;
let feedCache: { at: number; body: Promise<FeedResponse>; hasPredictions: boolean } | null = null;
let rebuilding = false;

/** Starts a build; a failed or degraded (perps-only) one never overwrites a healthy cached feed. */
function startBuild(previous: typeof feedCache): { at: number; body: Promise<FeedResponse>; hasPredictions: boolean } {
  const entry = { at: Date.now(), body: buildFeed(), hasPredictions: false };
  entry.body
    .then((res) => {
      entry.hasPredictions = res.cards.some((c) => c.kind === "prediction");
      if (!entry.hasPredictions && feedCache === entry) {
        // Don't pin a degraded perps-only response in memory; restore previous healthy cache or let next request retry.
        feedCache = previous?.hasPredictions ? previous : null;
      }
    })
    .catch(() => {
      if (feedCache === entry) feedCache = previous;
    });
  return entry;
}

export async function GET(req: Request): Promise<Response> {
  // Keep markets flowing while the app is in use: at most one keeper round per instance every
  // few minutes, run after this response is sent, so it never slows the feed.
  after(ambientKeeperRound);
  if (!feedCache) {
    feedCache = startBuild(null);
  } else if (Date.now() - feedCache.at > FEED_TTL_MS && !rebuilding) {
    // Stale-while-revalidate: answer with the last feed now; the fresh one replaces it when built.
    rebuilding = true;
    const prev = feedCache;
    const next = startBuild(prev);
    void next.body
      .then((res) => {
        // Never replace a healthy feed with a transient perps-only degradation.
        if (res.cards.some((c) => c.kind === "prediction") || !prev.hasPredictions) {
          feedCache = next;
        }
      })
      .catch(() => undefined) // a failed rebuild keeps serving the last feed
      .finally(() => {
        rebuilding = false;
      });
  }
  const base = await feedCache.body;
  const hasPreds = base.cards.some((c) => c.kind === "prediction");
  const rawInclude = new URL(req.url).searchParams.get("include")?.trim() ?? null;
  const includePda = rawInclude && rawInclude.length >= 32 && rawInclude.length <= 48 ? rawInclude : null;

  if (!includePda || base.cards.some((c) => c.kind === "prediction" && c.marketPda === includePda)) {
    return Response.json(base, {
      headers: {
        // Never edge-cache a degraded perps-only response so recovery is immediate.
        "Cache-Control": includePda || !hasPreds ? "no-store" : "public, s-maxage=20, stale-while-revalidate=60",
      },
    });
  }

  const extra = await fetchIncludedCard(includePda, Math.floor(Date.now() / 1000)).catch(() => null);
  const body: FeedResponse = extra
    ? {
        cards: [extra, ...base.cards],
        predictionMarkets: base.predictionMarkets.includes(includePda)
          ? base.predictionMarkets
          : [includePda, ...base.predictionMarkets],
        updatedAt: Date.now(),
      }
    : base;
  return Response.json(body, { headers: { "Cache-Control": "no-store" } });
}

async function buildFeed(): Promise<FeedResponse> {
  const now = Math.floor(Date.now() / 1000);
  const perpsRead = perpCards(now);
  const loadPredictions = () =>
    predictions(
      now,
      perpsRead.then(({ history }) => history),
      null
    );
  const [perps, prediction] = await Promise.all([
    perpsRead,
    // Retry once on transient devnet RPC 429 before degrading to perps-only.
    loadPredictions()
      .catch(async () => {
        await new Promise((r) => setTimeout(r, 500));
        return loadPredictions();
      })
      .catch(() => ({ cards: [] as PredictionCard[], allFlickMarkets: [] as string[] })),
  ]);

  // Perps each followed by markets on their asset, then markets on other listed assets. The
  // client re-orders for novelty and variety (`lib/feed-order.ts`); this is only the inventory.
  const perpSymbols = new Set<string>(perps.cards.map(({ symbol }) => symbol));
  const cards: FeedCard[] = [
    ...perps.cards.flatMap((perp) => [perp, ...prediction.cards.filter(({ symbol }) => symbol === perp.symbol)]),
    ...prediction.cards.filter(({ symbol }) => symbol === null || !perpSymbols.has(symbol)),
  ];
  return { cards, predictionMarkets: prediction.allFlickMarkets, updatedAt: Date.now() };
}
