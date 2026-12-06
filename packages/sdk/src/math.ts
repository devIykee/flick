import {
  BPS_DENOMINATOR,
  DEFAULT_MAINTENANCE_MARGIN_BPS,
  MAX_LEVERAGE,
  USDC_PRECISION,
} from "./constants.js";

/**
 * Integer ceiling division for non-negative bigints, mirroring on-chain `ceil_div_u128`.
 *
 * @param num - Numerator (>= 0n).
 * @param den - Denominator (> 0n).
 */
export function ceilDivBigInt(num: bigint, den: bigint): bigint {
  if (den <= 0n) throw new Error("Division by zero");
  if (num === 0n) return 0n;
  return (num + den - 1n) / den;
}

/**
 * Computes exact entry liquidation price in 1e6 USD (mirroring `flick_perps::math::compute_liquidation_price`).
 * Rounded conservatively against the trader (UP for long, DOWN for short).
 *
 * @param entryPrice1e6 - Entry mark price in 1e6 fixed-point USD.
 * @param leverage - Leverage multiplier (`1..=10`).
 * @param isLong - True for long, false for short.
 * @param maintenanceMarginBps - Maintenance margin in bps (default 500 = 5%).
 * @returns Liquidation price in 1e6 USD.
 */
export function computeLiquidationPrice1e6(
  entryPrice1e6: bigint,
  leverage: number,
  isLong: boolean,
  maintenanceMarginBps: number = DEFAULT_MAINTENANCE_MARGIN_BPS
): bigint {
  if (!Number.isInteger(leverage) || leverage < 1 || leverage > MAX_LEVERAGE) {
    throw new Error(`Invalid leverage: ${leverage}`);
  }
  const bpsDen = BigInt(BPS_DENOMINATOR);
  const initialMarginBps = bpsDen / BigInt(leverage);
  const mmBps = BigInt(maintenanceMarginBps);
  const bufferBps = initialMarginBps > mmBps ? initialMarginBps - mmBps : 0n;

  if (isLong) {
    const factor = bpsDen - bufferBps;
    return ceilDivBigInt(entryPrice1e6 * factor, bpsDen);
  }
  const factor = bpsDen + bufferBps;
  return (entryPrice1e6 * factor) / bpsDen;
}

/**
 * Convenience helper returning liquidation price in display USD for the Size Sheet.
 *
 * @param entryPriceUsd - Current live spot/mark price in USD.
 * @param leverage - Leverage multiplier (`1..=10`).
 * @param isLong - True for long, false for short.
 * @param maintenanceMarginBps - Maintenance margin in bps (default 500 = 5%).
 * @returns Liquidation price in USD.
 */
export function computeLiquidationPriceUsd(
  entryPriceUsd: number,
  leverage: number,
  isLong: boolean,
  maintenanceMarginBps: number = DEFAULT_MAINTENANCE_MARGIN_BPS
): number {
  const entry1e6 = BigInt(Math.round(entryPriceUsd * USDC_PRECISION));
  const liq1e6 = computeLiquidationPrice1e6(entry1e6, leverage, isLong, maintenanceMarginBps);
  return Number(liq1e6) / USDC_PRECISION;
}

/**
 * Computes directional unrealized PnL in 1e6 USDC (pool-favored rounding, matching on-chain).
 *
 * @param sizeNotional1e6 - Notional position size in 1e6 USDC.
 * @param entryPrice1e6 - Entry mark price in 1e6 USD.
 * @param currentPrice1e6 - Current mark price in 1e6 USD.
 * @param isLong - True for long, false for short.
 */
export function computeUnrealizedPnl1e6(
  sizeNotional1e6: bigint,
  entryPrice1e6: bigint,
  currentPrice1e6: bigint,
  isLong: boolean
): bigint {
  if (entryPrice1e6 <= 0n) return 0n;
  const delta = isLong
    ? currentPrice1e6 - entryPrice1e6
    : entryPrice1e6 - currentPrice1e6;
  const num = sizeNotional1e6 * delta;
  if (num >= 0n) {
    return num / entryPrice1e6;
  }
  return -ceilDivBigInt(-num, entryPrice1e6);
}

/**
 * Estimates maximum payout in USD for a prediction swipe at implied probability `probYes` (0..1),
 * accounting for the `$PREDICT` pm-AMM 2% USDC-leg swap fee.
 *
 * @param stakeUsd - Stake amount in USD (e.g. 10).
 * @param side - `"yes"` or `"no"`.
 * @param probYes - Current YES probability in `(0, 1)`.
 * @param feeRate - pm-AMM swap fee fraction (default `0.02` = 2%).
 * @returns Approximate max payout in USD if the chosen side wins (1 winning token = $1).
 */
export function estimatePredictionMaxPayoutUsd(
  stakeUsd: number,
  side: "yes" | "no",
  probYes: number,
  feeRate: number = 0.02
): number {
  const sidePrice = side === "yes" ? probYes : 1 - probYes;
  const clampedPrice = Math.min(Math.max(sidePrice, 0.01), 0.99);
  const netStake = stakeUsd * (1 - feeRate);
  return netStake / clampedPrice;
}
