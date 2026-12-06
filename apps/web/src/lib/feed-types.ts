import type { PYTH_PRICE_ACCOUNTS } from "@flick/sdk";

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

/** A perp market card. The price comes live from Pyth on-chain; only history is in the feed. */
export interface PerpCard extends CardBase {
  kind: "perp";
  symbol: MarketSymbol;
  /** `flick_perps` market id used for PDAs. */
  marketId: number;
  /** Pyth price 24h ago, the base for the 24h change line. Null when history is unavailable. */
  open24hUsd: number | null;
}

/** A binary prediction card backed by a live `$PREDICT` pm-AMM market. */
export interface PredictionCard extends CardBase {
  kind: "prediction";
  /** The asset the question is about. */
  symbol: MarketSymbol;
  /** The market's on-chain name. */
  question: string;
  /** Resolution time, Unix seconds: the resolver's expiry when one exists, else `end_ts`. */
  expiryTs: number;
  /** 0..1, from the market's reserves at feed time. */
  probYes: number;
  /** pm-AMM market PDA. */
  marketPda: string;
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
