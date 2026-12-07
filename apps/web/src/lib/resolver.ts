import { DEFAULT_FLICK_RESOLVER_PROGRAM_ID, PYTH_FEED_IDS } from "@flick/sdk";
import { PublicKey } from "@solana/web3.js";

import type { MarketSymbol } from "./feed-types";
import { getConnection } from "./solana";

/** `flick_resolver` `ResolverConfig` account size, discriminator included. */
const RESOLVER_CONFIG_SIZE = 100;

/** `flick_resolver` program, overridable per deployment. */
export const RESOLVER_PROGRAM = new PublicKey(
  process.env.NEXT_PUBLIC_FLICK_RESOLVER_PROGRAM_ID ?? DEFAULT_FLICK_RESOLVER_PROGRAM_ID.toBase58()
);

const SYMBOL_BY_FEED = new Map(
  (Object.entries(PYTH_FEED_IDS) as [MarketSymbol, string][]).map(([symbol, feed]) => [feed, symbol])
);

/** What `flick_resolver` will settle a pm-AMM market against. */
export interface ResolverTerms {
  /** pm-AMM market PDA. */
  market: PublicKey;
  /** Pyth feed id, hex without `0x`. */
  feedId: string;
  /** The asset, when the feed is one Flick lists. */
  symbol: MarketSymbol | null;
  /** YES wins if the Pyth price at expiry is at or above this, USD. */
  strikeUsd: number;
  /** Unix seconds; resolution uses the Pyth update published in `[expiry, expiry + 2s]`. */
  expiryTs: number;
  resolved: boolean;
  /** Set once resolved. */
  winner: "yes" | "no" | null;
  /** Pyth price the market resolved at, USD; null until resolved. */
  resolvedPriceUsd: number | null;
}

/**
 * Every `ResolverConfig`, keyed by pm-AMM market (base58). Layout (programs/flick_resolver
 * `ResolverConfig`): 8 discriminator, pm_amm_market (32), pyth_feed_id (32), strike_price u64,
 * expiry_ts i64, resolved bool, winning_side u8 (0 = yes), resolved_price u64.
 */
export async function fetchResolverTerms(): Promise<Map<string, ResolverTerms>> {
  const accounts = await getConnection().getProgramAccounts(RESOLVER_PROGRAM, {
    filters: [{ dataSize: RESOLVER_CONFIG_SIZE }],
  });
  const out = new Map<string, ResolverTerms>();
  for (const { account } of accounts) {
    const data = account.data;
    const market = new PublicKey(data.subarray(8, 40));
    const feedId = data.subarray(40, 72).toString("hex");
    const resolved = data[88] === 1;
    out.set(market.toBase58(), {
      market,
      feedId,
      symbol: SYMBOL_BY_FEED.get(feedId) ?? null,
      strikeUsd: Number(data.readBigUInt64LE(72)) / 1e6,
      expiryTs: Number(data.readBigInt64LE(80)),
      resolved,
      winner: resolved ? (data[89] === 0 ? "yes" : "no") : null,
      resolvedPriceUsd: resolved ? Number(data.readBigUInt64LE(90)) / 1e6 : null,
    });
  }
  return out;
}
