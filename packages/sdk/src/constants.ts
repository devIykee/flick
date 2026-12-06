import { PublicKey } from "@solana/web3.js";

/** Live $PREDICT pm-AMM program ID on Solana devnet & mainnet. */
export const PM_AMM_PROGRAM_ID = new PublicKey(
  "GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y"
);

/** Unified devnet mock USDC mint used by flick_perps and Flick's $PREDICT pm-AMM markets. */
export const DEVNET_USDC_MINT = new PublicKey(
  "8Z4XUCWgWRiqVwSERyTa6fjoWo3bTvb7nwm2oDZcNiBj"
);

/** Deployed devnet program ID for flick_perps. */
export const DEFAULT_FLICK_PERPS_PROGRAM_ID = new PublicKey(
  "Dx3TxSdKjXDdBHoizKcLd68WipozJJjZmG6rzmVHe4Rn"
);

/** Deployed devnet program ID for flick_resolver. */
export const DEFAULT_FLICK_RESOLVER_PROGRAM_ID = new PublicKey(
  "8Vy8RbpiB43MSSsg38ekXz9FH7GnaBjv5TVoMiH9UzDj"
);

/** Pyth Solana Receiver program ID on devnet & mainnet. */
export const PYTH_RECEIVER_PROGRAM_ID = new PublicKey(
  "rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ"
);

/** Public Pyth Hermes endpoint for live price streaming and pull updates. */
export const PYTH_HERMES_URL = "https://hermes.pyth.network";

/** Official Pyth price feed IDs (hex, without 0x prefix). */
export const PYTH_FEED_IDS = {
  SOL: "ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d",
  BTC: "e62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43",
  ETH: "ff61491a931112ddf1bd8147cd1b641375f79f5825126d665480874634fd0ace",
} as const;

/** Official Pyth Solana Receiver sponsored PriceUpdateV2 accounts (devnet & mainnet). */
export const PYTH_PRICE_ACCOUNTS = {
  SOL: new PublicKey("7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE"),
  BTC: new PublicKey("4cSM2e6rvbGQUFiJbqytoVMi5GgghSMr8LwVrT9VPSPo"),
  ETH: new PublicKey("42amVS4KgzR9rA28tkVYqVXjq9Qa8dcZQMbH5EYFX6XC"),
} as const;

/** Oracle staleness limit in seconds (matches on-chain MAX_ORACLE_AGE_SECS). */
export const MAX_ORACLE_AGE_SECS = 30;

/** Oracle confidence width limit in bps of price (100 bps = 1%, matches on-chain). */
export const MAX_ORACLE_CONF_BPS = 100;

/** Fixed-point precision for prices and USDC (1e6). */
export const USDC_PRECISION = 1_000_000;

/** Basis points denominator (100% = 10_000 bps). */
export const BPS_DENOMINATOR = 10_000;

/** Maximum leverage allowed by protocol and UI (10x). */
export const MAX_LEVERAGE = 10;

/** Allowed size chips in USD (per UI spec Section 3c). */
export const SIZE_CHIPS_USD = [5, 10, 25, 50] as const;

/** Allowed leverage chips for perp cards (per UI spec Section 3c). */
export const LEVERAGE_CHIPS = [2, 5, 10] as const;

/** Default maintenance margin in bps (5% of notional). */
export const DEFAULT_MAINTENANCE_MARGIN_BPS = 500;

/** Default perp trading fee in bps (0.10%). */
export const DEFAULT_PERP_FEE_BPS = 10;
