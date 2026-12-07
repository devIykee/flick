/**
 * Bundled logos (public/logos, from CoinGecko's API and each venue's own site icon, 2026-12-07):
 * the real marks of the assets flick lists and of the venues it quotes. Shown to identify the
 * asset or venue, never as an endorsement.
 */

const ASSET_LOGOS = new Set(["SOL", "BTC", "ETH", "PYTH", "DOGE", "XRP", "HYPE", "USDC"]);

/** `/logos/sol.png`, or null for an asset without a bundled logo. */
export function assetLogo(symbol: string | null | undefined): string | null {
  return symbol && ASSET_LOGOS.has(symbol) ? `/logos/${symbol.toLowerCase()}.png` : null;
}

/** Each quoted venue's logo. */
export const VENUE_LOGOS: Record<string, string> = {
  polymarket: "/logos/venues/polymarket.png",
  panta: "/logos/venues/panta.svg",
  world: "/logos/venues/world.png",
  phoenix: "/logos/venues/phoenix.png",
};
