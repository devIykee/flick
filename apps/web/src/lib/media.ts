/**
 * Optimizes known remote image URLs at the CDN layer so mobile clients never download raw
 * multi-megabyte uploads (e.g., 1.6 MB 1024×1024 Cloudinary PNGs shrink to ~45–65 KB WebP/JPEG).
 */
export function optimizeImageUrl(url: string | null | undefined): string | null {
  if (typeof url !== "string" || !url.startsWith("https://")) return null;
  // Cloudinary: inject automatic width/quality/format transform when not already transformed.
  if (url.includes("res.cloudinary.com/") && url.includes("/image/upload/")) {
    const marker = "/image/upload/";
    const idx = url.indexOf(marker);
    const rest = url.slice(idx + marker.length);
    if (/^v\d+\//.test(rest)) {
      return `${url.slice(0, idx + marker.length)}w_720,q_auto,f_auto/${rest}`;
    }
  }
  return url;
}

/**
 * Hosts registered in `next.config.ts` `images.remotePatterns` so Next.js Image Optimizer can
 * safely resize & convert them to AVIF/WebP (e.g., shrinking 5000×5000 1.6 MB PNGs to ~10 KB).
 */
const OPTIMIZABLE_HOSTS = new Set([
  "r2.thesportsdb.com",
  "i.ytimg.com",
  "m.world.xyz",
  "polymarket-upload.s3.us-east-2.amazonaws.com",
  "res.cloudinary.com",
]);

export function canNextOptimize(url: string): boolean {
  try {
    const host = new URL(url).hostname;
    return OPTIMIZABLE_HOSTS.has(host) || host.endsWith(".polymarket.com");
  } catch {
    return false;
  }
}

/**
 * True when an image URL is a square logo, league crest, or flat category icon that should be
 * staged cleanly inside an editorial emblem medallion instead of stretched/cropped across 16:9.
 */
export function isEmblemImageUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  try {
    const { hostname, pathname } = new URL(url);
    const p = pathname.toLowerCase();
    if (hostname === "m.world.xyz") {
      return (
        p.startsWith("/img/") ||
        /^\/(nba|epl|nfl|ncaafb|ncaab|nhl|mlb|mls|wnba|ucl|laliga|bundesliga|seriea|ligue1|f1|ufc|atp|wta)\//.test(p)
      );
    }
    if (hostname === "r2.thesportsdb.com" && p.includes("/team/badge/")) return true;
    if (hostname.includes("polymarket") && /\/(nfl|nba|mlb|nhl|ufc|epl|f1|mls|ncaab|ncaafb)\.(png|svg|webp)$/.test(p)) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export type CategoryIconKind = "weather" | "sports" | "politics" | "economy" | "crypto" | "tech" | "culture";

export interface CategoryPalette {
  /** Curated studio gradient backdrop. */
  background: string;
  /** Subtle radial accent glow behind the emblem/artwork. */
  glow: string;
  /** Semantic vector icon fallback. */
  icon: CategoryIconKind;
}

/** Curated editorial backdrop palettes per market category (used for emblems, loading shimmer, and broken-image fallback). */
export function categoryPalette(category: string | null | undefined): CategoryPalette {
  const c = (category ?? "").toLowerCase();
  if (c.includes("weather") || c.includes("climate") || c.includes("temp")) {
    return {
      background: "linear-gradient(135deg, #0e2439 0%, #1a3c5e 52%, #244e6b 100%)",
      glow: "radial-gradient(60% 70% at 50% 42%, rgb(125 211 252 / 0.28) 0%, transparent 72%)",
      icon: "weather",
    };
  }
  if (c.includes("sport") || c.includes("nfl") || c.includes("nba") || c.includes("football") || c.includes("basketball") || c.includes("tennis") || c.includes("hockey") || c.includes("soccer")) {
    return {
      background: "linear-gradient(135deg, #0d1924 0%, #162635 55%, #11241c 100%)",
      glow: "radial-gradient(60% 70% at 50% 45%, rgb(52 211 153 / 0.22) 0%, transparent 72%)",
      icon: "sports",
    };
  }
  if (c.includes("politic") || c.includes("election") || c.includes("gov") || c.includes("world")) {
    return {
      background: "linear-gradient(135deg, #161b2e 0%, #24223b 55%, #2d1c2b 100%)",
      glow: "radial-gradient(60% 70% at 50% 45%, rgb(148 163 184 / 0.22) 0%, transparent 72%)",
      icon: "politics",
    };
  }
  if (c.includes("econ") || c.includes("financ") || c.includes("macro") || c.includes("market") || c.includes("fed")) {
    return {
      background: "linear-gradient(135deg, #0f1f1d 0%, #172e2b 55%, #1c2432 100%)",
      glow: "radial-gradient(60% 70% at 50% 45%, rgb(45 212 191 / 0.22) 0%, transparent 72%)",
      icon: "economy",
    };
  }
  if (c.includes("crypto") || c.includes("defi") || c.includes("solana") || c.includes("btc")) {
    return {
      background: "linear-gradient(135deg, #131226 0%, #201c42 55%, #122334 100%)",
      glow: "radial-gradient(60% 70% at 50% 45%, rgb(129 140 248 / 0.26) 0%, transparent 72%)",
      icon: "crypto",
    };
  }
  if (c.includes("tech") || c.includes("ai") || c.includes("science")) {
    return {
      background: "linear-gradient(135deg, #111827 0%, #1e293b 55%, #1e1b4b 100%)",
      glow: "radial-gradient(60% 70% at 50% 45%, rgb(96 165 250 / 0.24) 0%, transparent 72%)",
      icon: "tech",
    };
  }
  return {
    background: "linear-gradient(135deg, #18181f 0%, #242130 55%, #1c222e 100%)",
    glow: "radial-gradient(60% 70% at 50% 45%, rgb(192 132 252 / 0.20) 0%, transparent 72%)",
    icon: "culture",
  };
}
