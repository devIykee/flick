/**
 * Every asset Flick lists prediction markets on, with its Pyth `Crypto.X/USD` feed. IDs were taken
 * from Hermes `/v2/price_feeds` on 2026-12-07 (SOL, BTC and ETH match `@flick/sdk`'s
 * `PYTH_FEED_IDS`). Only feeds our Hermes API key is entitled to are listed (JUP, WIF, SUI and JTO
 * returned "Not entitled" on 2026-12-07): resolution needs the historical update from Hermes.
 * Sub-cent assets (BONK) are left out too: `flick_resolver` stores strikes and
 * settlement prices at 1e-6 USD, too coarse for them. Perps exist only for SOL, BTC and ETH (`lib/markets.ts`); any of these can
 * carry trustless prediction markets, because `flick_resolver` settles against any Pyth feed.
 */
export const ASSETS = {
  SOL: { feedId: "ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d", name: "solana", strikeStep: 1 },
  BTC: { feedId: "e62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43", name: "bitcoin", strikeStep: 500 },
  ETH: { feedId: "ff61491a931112ddf1bd8147cd1b641375f79f5825126d665480874634fd0ace", name: "ethereum", strikeStep: 25 },
  PYTH: { feedId: "0bbf28e9a841a1cc788f6a361b17ca072d0ea3098a1e5df1c3922d06719579ff", name: "pyth", strikeStep: 0.005 },
  DOGE: { feedId: "dcef50dd0a4cd2dcc17e45df1676dcb336a11a61c69df7a0299b0150c672d25c", name: "dogecoin", strikeStep: 0.005 },
  XRP: { feedId: "ec5d399846a9209f3fe5881d70aae9268c94339ff9817e8d18ff19fa05eea1c8", name: "xrp", strikeStep: 0.01 },
  HYPE: { feedId: "4279e31cc369bbcc2faf022b382b080e32a8e689ff20fbc530d2a603eb6cd98b", name: "hyperliquid", strikeStep: 0.5 },
} as const;

/** A listed asset's ticker. */
export type AssetSymbol = keyof typeof ASSETS;

export const ASSET_SYMBOLS = Object.keys(ASSETS) as AssetSymbol[];

const BY_FEED = new Map<string, AssetSymbol>(ASSET_SYMBOLS.map((s) => [ASSETS[s].feedId, s]));

/** The listed asset for a Pyth feed id (hex, no `0x`), if any. */
export function assetForFeed(feedId: string): AssetSymbol | null {
  return BY_FEED.get(feedId.replace(/^0x/, "")) ?? null;
}

export function isAssetSymbol(s: string): s is AssetSymbol {
  return s in ASSETS;
}

/** Display precision for a USD price of this size. */
export function priceDigits(usd: number): number {
  return usd >= 10_000 ? 0 : usd >= 1 ? 2 : usd >= 0.01 ? 4 : 8;
}

/** `$61.48`, `$0.4321`, `$0.00002134`. */
export function formatUsd(usd: number): string {
  const d = priceDigits(Math.abs(usd));
  return usd.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: d, maximumFractionDigits: d });
}
