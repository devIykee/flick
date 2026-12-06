import type { MarketSymbol } from "./feed-types";

/** Perp markets in feed order, with their `flick_perps` market ids (created on devnet). */
export const PERP_MARKETS: readonly { symbol: MarketSymbol; marketId: number }[] = [
  { symbol: "SOL", marketId: 0 },
  { symbol: "BTC", marketId: 1 },
  { symbol: "ETH", marketId: 2 },
];
