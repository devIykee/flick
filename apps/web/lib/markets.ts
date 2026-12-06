import { PYTH_FEED_IDS } from "@flick/sdk";

import type { MarketSymbol } from "./feed-types";

/** Perp markets in feed order, with their `flick_perps` market ids. */
export const PERP_MARKETS: readonly { symbol: MarketSymbol; marketId: number }[] = [
  { symbol: "SOL", marketId: 0 },
  { symbol: "BTC", marketId: 1 },
  { symbol: "ETH", marketId: 2 },
];

/** Every Pyth feed the app reads. `/api/prices` serves exactly these, so it is not an open proxy. */
export const FEED_IDS: readonly string[] = Object.values(PYTH_FEED_IDS);
