import type { AssetSymbol } from "./assets";
import type { MarketSymbol } from "./feed-types";

/** `GET /api/admin/status` body. */
export interface AdminStatus {
  /** Which server secrets are set (never their values). */
  config: { pythApiKey: boolean; keeperKey: boolean; cronSecret: boolean; adminSecret: boolean; faucetAuthority: boolean };
  keeper: { address: string; sol: number; usdc: number } | null;
  oracle: { symbol: MarketSymbol; priceUsd: number; ageSecs: number; paused: boolean }[];
  perps: {
    poolTvlUsd: number | null;
    feeBps: number | null;
    cumulativeFeesUsd: number | null;
    insuranceUsd: number | null;
    triggerOrders: number;
    markets: {
      symbol: MarketSymbol;
      longOiUsd: number;
      shortOiUsd: number;
      oiCapUsd: number;
      fundingPerHour: number;
      longCount: number;
      shortCount: number;
      paused: boolean;
    }[];
  };
  predictions: {
    market: string;
    question: string;
    symbol: AssetSymbol | null;
    strikeUsd: number;
    expiryTs: number;
    status: "live" | "awaiting resolution" | "resolved";
    winner: "yes" | "no" | null;
    resolvedPriceUsd: number | null;
    probYes: number | null;
    liquidityUsd: number | null;
  }[];
  communityMarkets: {
    market: string;
    question: string;
    creator: string;
    expiryTs: number;
    probYes: number | null;
    liquidityUsd: number | null;
    moderation: "pending" | "approved" | "hidden";
    marketStatus: "live" | "expired" | "resolved";
    winner: "yes" | "no" | null;
  }[];
  updatedAt: number;
}

/** `POST /api/admin/action` body. */
export type AdminAction =
  | { action: "run-keeper" }
  | { action: "push-prices" }
  | { action: "resolve"; market: string }
  | { action: "propose-market"; symbol: AssetSymbol; expiryTs: number; strikeUsd?: number }
  | { action: "create-market"; symbol: AssetSymbol; expiryTs: number; strikeUsd?: number; liquidityUsd: number }
  | { action: "add-liquidity"; market: string; liquidityUsd: number }
  | { action: "fund-keeper"; usdc: number }
  | { action: "sports-next" }
  | { action: "mirror-next" }
  | { action: "approve-market"; market: string; approved: boolean };
