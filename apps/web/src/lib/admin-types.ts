import type { AssetSymbol } from "./assets";
import type { MarketSymbol } from "./feed-types";

export type AdminMarketKind = "pyth" | "sports" | "world" | "polymarket" | "panta" | "community" | "other";

export interface AdminMarketRow {
  market: string;
  question: string;
  kind: AdminMarketKind;
  authority: string;
  keeperOwned: boolean;
  symbol: AssetSymbol | null;
  strikeUsd: number | null;
  expiryTs: number;
  status: "live" | "awaiting resolution" | "resolved";
  winner: "yes" | "no" | null;
  resolvedPriceUsd: number | null;
  probYes: number | null;
  liquidityUsd: number | null;
  moderation: "pending" | "approved" | "hidden" | null;
}

/** `GET /api/admin/status` body. */
export interface AdminStatus {
  /** Which server secrets are set (never their values). */
  config: {
    pythApiKey: boolean;
    keeperKey: boolean;
    cronSecret: boolean;
    adminSecret: boolean;
    faucetAuthority: boolean;
    database: boolean;
  };
  keeper: { address: string; sol: number; usdc: number } | null;
  oracle: { symbol: MarketSymbol; priceUsd: number; ageSecs: number; paused: boolean }[];
  fees: {
    /** Keeper wallet USDC balance (receives 1% creator fee on all keeper-owned sports/mirror markets). */
    keeperUsdcBalance: number | null;
    /** Number of Flick pm-AMM markets whose `authority` is the keeper wallet (earning 1% swap fees). */
    keeperFeeMarkets: number;
    /** Total USDC currently held inside keyless `flick_resolver` PDA `creator_usdc` fee accounts. */
    resolverPdaFeesUsd: number;
    /** Total USDC vault liquidity across all Flick pm-AMM markets. */
    pmAmmLiquidityUsd: number;
    /** Total open/live Flick pm-AMM markets. */
    pmAmmActiveMarkets: number;
    /** Total Flick pm-AMM markets (all states). */
    pmAmmTotalMarkets: number;
    /** Cumulative fees collected by `flick_perps` (80% LP pool / 20% Insurance). */
    perpsCumulativeFeesUsd: number | null;
  };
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
  /** Unified directory of every Flick pm-AMM market (Pyth, Sports, World, Polymarket, Panta, Community). */
  allMarkets: AdminMarketRow[];
  /** Recent operator activity persisted in Neon Postgres when connected. */
  recentActivity: { at: number; action: string; ok: boolean; text: string }[];
  updatedAt: number;
}

/** `POST /api/admin/action` body. */
export type AdminAction =
  | { action: "run-keeper" }
  | { action: "push-prices" }
  | { action: "resolve"; market: string }
  | { action: "resolve-keeper-market"; market: string; side: "yes" | "no" }
  | { action: "propose-market"; symbol: AssetSymbol; expiryTs: number; strikeUsd?: number }
  | { action: "create-market"; symbol: AssetSymbol; expiryTs: number; strikeUsd?: number; liquidityUsd: number }
  | { action: "add-liquidity"; market: string; liquidityUsd: number }
  | { action: "fund-keeper"; usdc: number }
  | { action: "sports-next" }
  | { action: "mirror-next" }
  | { action: "approve-market"; market: string; approved: boolean }
  | { action: "send-usdc"; recipient: string; usdc: number; source: "keeper" | "mint" };
