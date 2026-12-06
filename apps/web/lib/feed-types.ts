import type { PYTH_FEED_IDS, PythRawPrice } from "@flick/sdk";

/** Assets with a Pyth feed in the SDK. */
export type MarketSymbol = keyof typeof PYTH_FEED_IDS;

interface CardBase {
  id: string;
  symbol: MarketSymbol;
  feedId: string;
  /** Oldest first. USD for perps, YES probability (0..1) for predictions. */
  sparkline: number[];
  /** Share of flicks on the long / yes side, 0..100. */
  sentimentPct: number;
}

/** A perp market card. Price comes live from `/api/prices`; only history is in the feed. */
export interface PerpCard extends CardBase {
  kind: "perp";
  /** `flick_perps` market id used for PDAs. */
  marketId: number;
  /** Pyth price 24h ago, the base for the 24h change line. */
  open24hUsd: number;
}

/** A binary prediction card backed by a `$PREDICT` pm-AMM market. */
export interface PredictionCard extends CardBase {
  kind: "prediction";
  question: string;
  /** Unix seconds. */
  expiryTs: number;
  /** 0..1 */
  probYes: number;
  /** pm-AMM market PDA, or null when the card has no on-chain market and must not trade. */
  marketPda: string | null;
}

/** One card in the feed. */
export type FeedCard = PerpCard | PredictionCard;

/** `GET /api/feed` body. */
export interface FeedResponse {
  cards: FeedCard[];
}

/** `GET /api/prices` body. Raw, ungated: the browser runs the SDK gate on its own clock. */
export interface PricesResponse {
  prices: PythRawPrice[];
}
