import type { PYTH_PRICE_ACCOUNTS } from "@flick/sdk";

import type { AssetSymbol } from "./assets";
import type { PriceGap, VenueQuote } from "./venues";

/** Assets with a sponsored on-chain Pyth price account in the SDK. */
export type MarketSymbol = keyof typeof PYTH_PRICE_ACCOUNTS;

interface CardBase {
  id: string;
  /**
   * Oldest first, hourly over the last 24h, from Pyth. USD of the perp's asset, or of the asset a
   * prediction is about (pm-AMM keeps no price history to draw instead). Empty when unavailable.
   */
  sparkline: number[];
  /** Share of flicks on the long / yes side, 0..100. Null before anyone has flicked. */
  sentimentPct: number | null;
}

/** On-chain `flick_perps` market terms and state, read at feed time. */
export interface PerpStats {
  /** Open and close fee, bps of notional. */
  feeBps: number;
  /** Liquidation when equity falls below this share of notional, bps. */
  maintenanceMarginBps: number;
  maxLeverage: number;
  /** Minimum collateral per position, USD. */
  minCollateralUsd: number;
  longOiUsd: number;
  shortOiUsd: number;
  /** Per-side open-interest cap now (volatility-scaled share of pool TVL), USD. */
  oiCapUsd: number;
  /** Hourly funding as a fraction, positive when longs pay shorts. */
  fundingPerHour: number;
  /** Shared LP pool backing every perp, USD. */
  poolTvlUsd: number;
  paused: boolean;
}

/** A perp market card. The price comes live from Pyth on-chain; only history is in the feed. */
export interface PerpCard extends CardBase {
  kind: "perp";
  symbol: MarketSymbol;
  /** `flick_perps` market id used for PDAs. */
  marketId: number;
  /** Pyth price 24h ago, the base for the 24h change line. Null when history is unavailable. */
  open24hUsd: number | null;
  /** Null when the market account could not be read. */
  stats: PerpStats | null;
}

/** A real-world event behind a prediction (football, basketball), from TheSportsDB. */
export interface EventInfo {
  sport: "football" | "basketball" | "american football" | "hockey";
  league: string;
  home: string;
  away: string;
  /** Unix seconds. */
  kickoffTs: number;
  venue: string | null;
  homeBadge: string | null;
  awayBadge: string | null;
  /** True 16:9 stadium / team action photo (`strFanart1/medium`), when available. */
  homeBanner?: string | null;
  /** Official 6-digit hex team colors from TheSportsDB for broadcast matchday wash. */
  homeColor?: string | null;
  awayColor?: string | null;
  /** YouTube id of the latest official highlights of either team. */
  highlightsVideoId: string | null;
  highlightsTitle: string | null;
  /** Where to watch, by country. */
  tv: { channel: string; country: string }[];
  /** Odds for the same match on World (world.xyz), when `WORLD_API_KEY` is set and it lists it. */
  world: { yes: number; url: string } | null;
}

/** A real-world question mirrored from another prediction market (Polymarket or Panta). */
export interface ExternalInfo {
  source: "polymarket" | "panta" | "world";
  /** weather, culture, tech, science, economy, politics, nfl, tennis. */
  category: string;
  /** The full question as the source words it. */
  question: string;
  /** The source's YES price now, 0..1. */
  sourceYes: number | null;
  image: string | null;
  url: string;
  /** Polymarket CLOB token id for the source's YES price history, when the source has one. */
  historyToken: string | null;
}

/** A binary prediction card backed by a live `$PREDICT` pm-AMM market. */
export interface PredictionCard extends CardBase {
  kind: "prediction";
  /** The asset the question is about; null for real-world events. */
  symbol: AssetSymbol | null;
  /** The match behind a sports market; null for price markets. */
  event: EventInfo | null;
  /** The source market behind a mirrored real-world question; null otherwise. */
  external: ExternalInfo | null;
  /** The same question's YES price on other venues (Polymarket, World, Panta), when matched. */
  venues: VenueQuote[];
  /** The widest buy-YES-here / buy-NO-there gap across flick and those venues, if ≥ 3 points. */
  gap: PriceGap | null;
  /** The market's on-chain name. */
  question: string;
  /** Resolution time, Unix seconds: the resolver's expiry when one exists, else `end_ts`. */
  expiryTs: number;
  /** 0..1, from the market's reserves at feed time. */
  probYes: number;
  /** pm-AMM market PDA. */
  marketPda: string;
  /** YES wins at or above this Pyth price at expiry; null for markets no resolver settles. */
  strikeUsd: number | null;
  /** Settled trustlessly by `flick_resolver` from Pyth (else by the market's authority). */
  resolverBacked: boolean;
  /** USDC held by the market's vault. Null when unread. */
  liquidityUsd: number | null;
  /** Wallets holding each side. Null when unread. */
  yesHolders: number | null;
  noHolders: number | null;
  /** Creator wallet address for user-created custom question markets (Mode B). */
  creator?: string | null;
  /** True when created by a user in the custom question namespace (`5_000_000_000+`). */
  community?: boolean;
  /** True when loaded directly via deep link before `/admin` approves it for the public feed. */
  pendingReview?: boolean;
}

/** One card in the feed. */
export type FeedCard = PerpCard | PredictionCard;

/** `GET /api/feed` body. */
export interface FeedResponse {
  cards: FeedCard[];
  /**
   * Every Flick pm-AMM market (USDC collateral), in any state, so the client can read prediction
   * holdings, including resolved markets to claim, without scanning the whole pm-AMM program.
   */
  predictionMarkets: string[];
  /** Unix ms. */
  updatedAt: number;
}
