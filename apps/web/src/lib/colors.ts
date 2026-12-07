/**
 * Colour for the secondary screens (market view, positions, wallet, settings). The feed keeps
 * the spec's restrained palette; everything one tap away may be lively (owner's request,
 * 2026-12-07, after TikTok: a quiet main feed, colourful pages behind it). See docs/ui.md
 * "Additions".
 */

/** Each asset's own brand colour, used for its monogram. */
export const ASSET_COLORS: Record<string, string> = {
  SOL: "linear-gradient(135deg, #9945FF 0%, #14F195 100%)",
  BTC: "#F7931A",
  ETH: "#627EEA",
  PYTH: "#7142CF",
  DOGE: "#C2A633",
  XRP: "#00AAE4",
  HYPE: "#50D2C1",
};

/** One solid colour per asset for glows and tints (the first stop of gradients). */
export const ASSET_SOLID: Record<string, string> = {
  SOL: "#9945FF",
  BTC: "#F7931A",
  ETH: "#627EEA",
  PYTH: "#7142CF",
  DOGE: "#C2A633",
  XRP: "#00AAE4",
  HYPE: "#50D2C1",
};

/** iOS system colours for settings and wallet icon tiles (legible under white glyphs). */
export const TILE = {
  purple: "#AF52DE",
  blue: "#0A84FF",
  green: "#30B158",
  orange: "#FF9500",
  pink: "#FF2D55",
  gray: "#8E8E93",
  teal: "#30B0C7",
} as const;

/** FNV-1a: a fast, stable 32-bit hash of a string. */
function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/**
 * A two-hue gradient unique to a wallet address, so the same trader looks the same in holders,
 * the trade feed and the wallet view. Saturation and lightness are fixed so white initials stay
 * legible (≥ 3:1 for the bold label text) on every hue.
 */
export function addressGradient(address: string): string {
  const h = hash(address);
  const a = h % 360;
  const b = (a + 40 + ((h >>> 9) % 80)) % 360;
  return `linear-gradient(135deg, hsl(${a} 70% 42%) 0%, hsl(${b} 75% 38%) 100%)`;
}
