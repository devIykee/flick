/**
 * Decoders for `flick_perps` accounts the app shows to users and the admin panel. Layouts follow
 * `programs/flick_perps/src/state.rs` (Anchor: 8-byte discriminator, then fields in order).
 */

const BPS = 10_000;
const USD = 1_000_000;
/** `MAX_SKEW_BPS` in `programs/flick_perps/src/math.rs`. */
const MAX_SKEW_BPS = 500;
/** `MAX_FUNDING_RATE_BPS_PER_HOUR` in `programs/flick_perps/src/math.rs`. */
const MAX_FUNDING_BPS_PER_HOUR = 50;

/** `Pool`: authority, collateral_mint, vault, total_liquidity u64, fee_bps u16, cumulative_fees u64. */
export interface PoolState {
  tvlUsd: number;
  feeBps: number;
  cumulativeFeesUsd: number;
}

export function decodePool(d: Buffer): PoolState | null {
  if (d.length < 122) return null;
  return {
    tvlUsd: Number(d.readBigUInt64LE(104)) / USD,
    feeBps: d.readUInt16LE(112),
    cumulativeFeesUsd: Number(d.readBigUInt64LE(114)) / USD,
  };
}

/** `Market`: id, symbol, feed, OI cap / maintenance / liquidation bps, funding and OI state. */
export interface MarketState {
  maxOiBpsOfTvl: number;
  maintenanceMarginBps: number;
  liquidationRewardBps: number;
  kappaBpsPerHour: number;
  skewScaleUsd: number;
  longOiUsd: number;
  shortOiUsd: number;
  longCount: number;
  shortCount: number;
  paused: boolean;
}

export function decodeMarket(d: Buffer): MarketState | null {
  if (d.length < 14) return null;
  let o = 8 + 2 + 4 + d.readUInt32LE(10) + 32;
  if (d.length < o + 6 + 32 + 16 + 8 + 16 + 1) return null;
  const maxOiBpsOfTvl = d.readUInt16LE(o);
  const maintenanceMarginBps = d.readUInt16LE(o + 2);
  const liquidationRewardBps = d.readUInt16LE(o + 4);
  o += 6;
  const kappaBpsPerHour = Number(d.readBigUInt64LE(o));
  const skewScaleUsd = Number(d.readBigUInt64LE(o + 8)) / USD;
  const longOiUsd = Number(d.readBigUInt64LE(o + 16)) / USD;
  const shortOiUsd = Number(d.readBigUInt64LE(o + 24)) / USD;
  o += 32 + 16 + 8; // cumulative_funding_long i128, last_funding_ts i64
  return {
    maxOiBpsOfTvl,
    maintenanceMarginBps,
    liquidationRewardBps,
    kappaBpsPerHour,
    skewScaleUsd,
    longOiUsd,
    shortOiUsd,
    longCount: Number(d.readBigUInt64LE(o)),
    shortCount: Number(d.readBigUInt64LE(o + 8)),
    paused: d[o + 16] === 1,
  };
}

/** `MarketRisk`: market, var_per_sec u128, last_price, last_ts, samples u32, target u128, half-life u32, min scale u16. */
export interface RiskState {
  varPerSec1e18: bigint;
  samples: number;
  targetVarPerSec1e18: bigint;
  minCapScaleBps: number;
}

export function decodeRisk(d: Buffer): RiskState | null {
  if (d.length < 98) return null;
  const u128 = (at: number) => d.readBigUInt64LE(at) + (d.readBigUInt64LE(at + 8) << 64n);
  return {
    varPerSec1e18: u128(40),
    samples: d.readUInt32LE(72),
    targetVarPerSec1e18: u128(76),
    minCapScaleBps: d.readUInt16LE(96),
  };
}

/** `Insurance`: balance u64, covered u64 (USD 1e6). */
export function decodeInsuranceBalanceUsd(d: Buffer): number | null {
  return d.length < 16 ? null : Number(d.readBigUInt64LE(8)) / USD;
}

/** Mirrors `vol_scaled_cap_bps`: the per-side OI cap shrinks when realized variance exceeds target. */
export function oiCapBps(market: MarketState, risk: RiskState | null): number {
  const base = market.maxOiBpsOfTvl;
  if (!risk || risk.samples < 2 || risk.varPerSec1e18 === 0n || risk.varPerSec1e18 <= risk.targetVarPerSec1e18) {
    return base;
  }
  let scale = (risk.targetVarPerSec1e18 * BigInt(BPS)) / risk.varPerSec1e18;
  if (scale < BigInt(risk.minCapScaleBps)) scale = BigInt(risk.minCapScaleBps);
  if (scale > BigInt(BPS)) scale = BigInt(BPS);
  return Math.floor((base * Number(scale)) / BPS);
}

/**
 * Current hourly funding rate as a fraction (0.0001 = 0.01%/h), positive when longs pay shorts.
 * Mirrors `compute_mark_price` and `compute_funding_delta`: the mark is skewed by net OI over
 * `skew_scale` (clamped to ±5%), and funding is that premium times kappa, clamped to ±0.5%/h.
 */
export function fundingRatePerHour(market: MarketState): number {
  if (market.skewScaleUsd <= 0) return 0;
  const skewBps = Math.max(
    -MAX_SKEW_BPS,
    Math.min(MAX_SKEW_BPS, ((market.longOiUsd - market.shortOiUsd) * BPS) / market.skewScaleUsd)
  );
  const rateBps = Math.max(
    -MAX_FUNDING_BPS_PER_HOUR,
    Math.min(MAX_FUNDING_BPS_PER_HOUR, (skewBps * market.kappaBpsPerHour) / BPS)
  );
  return rateBps / BPS;
}
