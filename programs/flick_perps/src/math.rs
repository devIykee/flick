//! Pure fixed-point math for `flick_perps`.
//!
//! All arithmetic is checked integer math (`u128`/`i128`). Zero floats.
//! Every rounding operation favors the shared pool over the trader:
//! - fees round UP
//! - trader profits round DOWN; trader losses round UP
//! - funding owed by trader rounds UP; funding received by trader rounds DOWN
//! - maintenance margin rounds UP
//!
//! Theoretical grounding:
//! - Funding rate: Ackerer, Hugonnier, Jermann (2026), arXiv:2310.11771
//! - Mark-index anchoring & deviation bounds: He, Manela, Ross, von Wachter (2022/2026), arXiv:2212.06888
//! - Shared-pool LVR & OI caps: Milionis et al. (2022/2026), arXiv:2208.06046

use anchor_lang::prelude::*;

use crate::errors::FlickPerpsError;

/// Fixed-point price and USDC precision (1e6).
pub const PRICE_PRECISION: u128 = 1_000_000;

/// Fixed-point funding accumulator precision (1e12) for high-resolution hourly accrual.
pub const FUNDING_PRECISION: i128 = 1_000_000_000_000;

/// Basis points denominator (10_000 bps = 100%).
pub const BPS_DENOMINATOR: u128 = 10_000;

/// Seconds per funding interval (1 hour = 3600s).
pub const FUNDING_INTERVAL_SECS: i128 = 3_600;

/// Maximum permitted leverage (non-negotiable spec requirement: 10x).
pub const MAX_LEVERAGE: u8 = 10;

/// Maximum funding rate cap per hour in basis points (50 bps/hr = 0.50%/hr)
/// to bound extreme skew spikes (He et al. trading-cost deviation bounds).
pub const MAX_FUNDING_RATE_BPS_PER_HOUR: i128 = 50;

/// Maximum virtual mark-price skew premium/discount in bps (500 bps = 5%).
pub const MAX_SKEW_BPS: i128 = 500;

/// Minimum collateral per perp position ($1.00 USDC = 1_000_000 micro-USDC) to block dust spam.
pub const MIN_COLLATERAL: u64 = 1_000_000;

/// Computes adverse confidence-band execution price (blocks sandwiching & confidence-interval LVR):
/// - `is_buy == true` (Long open, Short close): `price + conf`
/// - `is_buy == false` (Short open, Long close): `max(1, price - conf)`
pub fn compute_execution_price_with_conf(price: u64, conf: u64, is_buy: bool) -> Result<u64> {
    require!(price > 0, FlickPerpsError::InvalidOraclePrice);
    if is_buy {
        price
            .checked_add(conf)
            .ok_or_else(|| error!(FlickPerpsError::MathOverflow))
    } else {
        Ok(price.saturating_sub(conf).max(1))
    }
}

/// Integer ceiling division: `ceil(num / den)` for unsigned values.
pub fn ceil_div_u128(num: u128, den: u128) -> Result<u128> {
    require!(den > 0, FlickPerpsError::MathOverflow);
    if num == 0 {
        return Ok(0);
    }
    let adjusted = num
        .checked_add(den.checked_sub(1).ok_or(FlickPerpsError::MathOverflow)?)
        .ok_or(FlickPerpsError::MathOverflow)?;
    adjusted
        .checked_div(den)
        .ok_or_else(|| error!(FlickPerpsError::MathOverflow))
}

/// Computes trading fee rounded UP (against trader, in favor of pool).
pub fn compute_fee_ceil(notional: u64, fee_bps: u16) -> Result<u64> {
    let num = (notional as u128)
        .checked_mul(fee_bps as u128)
        .ok_or(FlickPerpsError::MathOverflow)?;
    let fee = ceil_div_u128(num, BPS_DENOMINATOR)?;
    u64::try_from(fee).map_err(|_| error!(FlickPerpsError::MathOverflow))
}

/// Computes maintenance margin rounded UP (favors pool solvency).
pub fn compute_maintenance_margin_ceil(notional: u64, maintenance_margin_bps: u16) -> Result<u64> {
    let num = (notional as u128)
        .checked_mul(maintenance_margin_bps as u128)
        .ok_or(FlickPerpsError::MathOverflow)?;
    let mm = ceil_div_u128(num, BPS_DENOMINATOR)?;
    u64::try_from(mm).map_err(|_| error!(FlickPerpsError::MathOverflow))
}

/// Computes the virtual perp mark price from Pyth index price and pool OI skew:
/// `P_perp = P_index * (1 + clamp((long_oi - short_oi) / skew_scale, -5%, +5%))`
///
/// When `long_oi > short_oi`, `P_perp > P_index`, driving positive funding (longs pay shorts)
/// per Ackerer, Hugonnier, Jermann (2026) so the pool's directional exposure mean-reverts.
pub fn compute_mark_price(
    index_price: u64,
    long_oi: u64,
    short_oi: u64,
    skew_scale: u64,
) -> Result<u64> {
    if skew_scale == 0 {
        return Ok(index_price);
    }
    let skew = (long_oi as i128)
        .checked_sub(short_oi as i128)
        .ok_or(FlickPerpsError::MathOverflow)?;
    let raw_skew_bps = skew
        .checked_mul(BPS_DENOMINATOR as i128)
        .ok_or(FlickPerpsError::MathOverflow)?
        .checked_div(skew_scale as i128)
        .ok_or(FlickPerpsError::MathOverflow)?;
    let clamped_skew_bps = raw_skew_bps.clamp(-MAX_SKEW_BPS, MAX_SKEW_BPS);

    let multiplier = (BPS_DENOMINATOR as i128)
        .checked_add(clamped_skew_bps)
        .ok_or(FlickPerpsError::MathOverflow)?;
    let mark = (index_price as i128)
        .checked_mul(multiplier)
        .ok_or(FlickPerpsError::MathOverflow)?
        .checked_div(BPS_DENOMINATOR as i128)
        .ok_or(FlickPerpsError::MathOverflow)?;

    u64::try_from(mark).map_err(|_| error!(FlickPerpsError::MathOverflow))
}

/// Computes the incremental funding index delta over `dt_secs` per Ackerer et al. (2026):
/// `funding_rate_per_hour = clamp(kappa * (P_perp - P_index) / P_index, -MAX, +MAX)`
/// `delta_cumulative_funding = funding_rate_per_hour * dt_secs / 3600` (scaled by `FUNDING_PRECISION`).
///
/// Positive delta means longs pay shorts; negative delta means shorts pay longs.
pub fn compute_funding_delta(
    index_price: u64,
    mark_price: u64,
    kappa_bps_per_hour: u64,
    dt_secs: i64,
) -> Result<i128> {
    if dt_secs <= 0 || index_price == 0 {
        return Ok(0);
    }
    let price_diff = (mark_price as i128)
        .checked_sub(index_price as i128)
        .ok_or(FlickPerpsError::MathOverflow)?;

    // premium_1e12 = (P_perp - P_index) * 1e12 / P_index
    let premium_1e12 = price_diff
        .checked_mul(FUNDING_PRECISION)
        .ok_or(FlickPerpsError::MathOverflow)?
        .checked_div(index_price as i128)
        .ok_or(FlickPerpsError::MathOverflow)?;

    // rate_per_hour_1e12 = premium_1e12 * kappa_bps_per_hour / 10_000
    let raw_rate_1e12 = premium_1e12
        .checked_mul(kappa_bps_per_hour as i128)
        .ok_or(FlickPerpsError::MathOverflow)?
        .checked_div(BPS_DENOMINATOR as i128)
        .ok_or(FlickPerpsError::MathOverflow)?;

    // Clamp hourly rate to [-MAX_FUNDING_RATE_BPS_PER_HOUR, +MAX_FUNDING_RATE_BPS_PER_HOUR]
    let max_rate_1e12 = MAX_FUNDING_RATE_BPS_PER_HOUR
        .checked_mul(FUNDING_PRECISION)
        .ok_or(FlickPerpsError::MathOverflow)?
        .checked_div(BPS_DENOMINATOR as i128)
        .ok_or(FlickPerpsError::MathOverflow)?;
    let clamped_rate_1e12 = raw_rate_1e12.clamp(-max_rate_1e12, max_rate_1e12);

    // delta = clamped_rate_1e12 * dt_secs / 3600
    clamped_rate_1e12
        .checked_mul(dt_secs as i128)
        .ok_or(FlickPerpsError::MathOverflow)?
        .checked_div(FUNDING_INTERVAL_SECS)
        .ok_or_else(|| error!(FlickPerpsError::MathOverflow))
}

/// Computes signed funding payment for a position (positive = trader OWES pool,
/// negative = pool owes trader). Rounds in favor of the pool (up when owed, down when received).
pub fn compute_position_funding_payment(
    size_notional: u64,
    is_long: bool,
    cumulative_funding_long: i128,
    entry_funding: i128,
) -> Result<i128> {
    let funding_diff = cumulative_funding_long
        .checked_sub(entry_funding)
        .ok_or(FlickPerpsError::MathOverflow)?;
    let signed_diff = if is_long {
        funding_diff
    } else {
        funding_diff
            .checked_neg()
            .ok_or(FlickPerpsError::MathOverflow)?
    };

    let num = (size_notional as i128)
        .checked_mul(signed_diff)
        .ok_or(FlickPerpsError::MathOverflow)?;

    if num >= 0 {
        // Trader owes pool -> round UP (ceil)
        let payment = ceil_div_u128(num as u128, FUNDING_PRECISION as u128)?;
        i128::try_from(payment).map_err(|_| error!(FlickPerpsError::MathOverflow))
    } else {
        // Pool owes trader -> round DOWN in magnitude (truncation toward zero)
        Ok(num / FUNDING_PRECISION)
    }
}

/// Computes directional PnL in USDC (1e6) for a position:
/// `pnl = size_notional * (exit_price - entry_price) / entry_price` (long)
/// `pnl = size_notional * (entry_price - exit_price) / entry_price` (short)
///
/// Rounds against the trader (profit rounds DOWN, loss rounds UP in magnitude).
pub fn compute_pnl_pool_favored(
    size_notional: u64,
    entry_price: u64,
    exit_price: u64,
    is_long: bool,
) -> Result<i128> {
    require!(entry_price > 0, FlickPerpsError::InvalidOraclePrice);

    let price_delta = if is_long {
        (exit_price as i128)
            .checked_sub(entry_price as i128)
            .ok_or(FlickPerpsError::MathOverflow)?
    } else {
        (entry_price as i128)
            .checked_sub(exit_price as i128)
            .ok_or(FlickPerpsError::MathOverflow)?
    };

    let num = (size_notional as i128)
        .checked_mul(price_delta)
        .ok_or(FlickPerpsError::MathOverflow)?;

    if num >= 0 {
        // Profit: round DOWN (floor toward zero)
        Ok(num / (entry_price as i128))
    } else {
        // Loss: round UP in magnitude (away from zero, favors pool)
        let neg_num = num.checked_neg().ok_or(FlickPerpsError::MathOverflow)?;
        let abs_loss = ceil_div_u128(neg_num as u128, entry_price as u128)?;
        let loss_i128 =
            i128::try_from(abs_loss).map_err(|_| error!(FlickPerpsError::MathOverflow))?;
        loss_i128
            .checked_neg()
            .ok_or_else(|| error!(FlickPerpsError::MathOverflow))
    }
}

/// Checks whether adding `additional_notional` to `current_side_oi` stays within
/// the market's LVR open-interest cap (`pool_tvl * max_oi_bps_of_tvl / 10_000`).
pub fn check_oi_cap(
    current_side_oi: u64,
    additional_notional: u64,
    pool_tvl: u64,
    max_oi_bps_of_tvl: u16,
) -> Result<()> {
    let max_oi = (pool_tvl as u128)
        .checked_mul(max_oi_bps_of_tvl as u128)
        .ok_or(FlickPerpsError::MathOverflow)?
        .checked_div(BPS_DENOMINATOR)
        .ok_or(FlickPerpsError::MathOverflow)?;
    let new_oi = (current_side_oi as u128)
        .checked_add(additional_notional as u128)
        .ok_or(FlickPerpsError::MathOverflow)?;
    require!(new_oi <= max_oi, FlickPerpsError::OpenInterestCapExceeded);
    Ok(())
}

/// Computes the exact liquidation price (in 1e6 USD) at entry (ignoring accrued funding):
/// Equity hits maintenance margin when `collateral + pnl = size_notional * mm_bps / 10_000`.
/// For long:  `P_liq = P_entry * (1 - (1/L - mm))`
/// For short: `P_liq = P_entry * (1 + (1/L - mm))`
/// Rounded against the trader (slightly higher for longs, slightly lower for shorts).
pub fn compute_liquidation_price(
    entry_price: u64,
    leverage: u8,
    maintenance_margin_bps: u16,
    is_long: bool,
) -> Result<u64> {
    require!(
        leverage >= 1 && leverage <= MAX_LEVERAGE,
        FlickPerpsError::InvalidLeverage
    );
    let initial_margin_bps = BPS_DENOMINATOR
        .checked_div(leverage as u128)
        .ok_or(FlickPerpsError::MathOverflow)?;
    let buffer_bps = initial_margin_bps
        .checked_sub(maintenance_margin_bps as u128)
        .unwrap_or(0);

    let p = entry_price as u128;
    let liq = if is_long {
        let factor = BPS_DENOMINATOR
            .checked_sub(buffer_bps)
            .ok_or(FlickPerpsError::MathOverflow)?;
        // Round UP for long (more conservative)
        ceil_div_u128(
            p.checked_mul(factor).ok_or(FlickPerpsError::MathOverflow)?,
            BPS_DENOMINATOR,
        )?
    } else {
        let factor = BPS_DENOMINATOR
            .checked_add(buffer_bps)
            .ok_or(FlickPerpsError::MathOverflow)?;
        // Round DOWN for short (more conservative)
        p.checked_mul(factor)
            .ok_or(FlickPerpsError::MathOverflow)?
            .checked_div(BPS_DENOMINATOR)
            .ok_or(FlickPerpsError::MathOverflow)?
    };

    u64::try_from(liq).map_err(|_| error!(FlickPerpsError::MathOverflow))
}

/// Share of every trading fee that funds the insurance bucket (20%).
pub const INSURANCE_FEE_SHARE_BPS: u128 = 2_000;

/// Longest gap folded into one volatility sample; longer gaps are treated as this long so a
/// stale market does not read as calm.
pub const MAX_VOL_SAMPLE_GAP_SECS: i64 = 86_400;

/// Default target variance per second (1e18 scale) = 100% annualized volatility:
/// `1.0² / 31_536_000 s × 1e18`.
pub const DEFAULT_TARGET_VAR_PER_SEC_1E18: u128 = 31_709_791_983;

/// Default EWMA half-life (1 hour).
pub const DEFAULT_VOL_HALF_LIFE_SECS: u32 = 3_600;

/// Default floor on the cap scale (25% of base).
pub const DEFAULT_MIN_CAP_SCALE_BPS: u16 = 2_500;

/// Flat reward to whoever executes a triggered TP/SL order (0.10 USDC), capped by the payout.
pub const TRIGGER_KEEPER_REWARD: u64 = 100_000;

/// The part of `fee` that funds insurance (rounded down; the rest stays with LPs).
pub fn insurance_share(fee: u64) -> u64 {
    ((fee as u128) * INSURANCE_FEE_SHARE_BPS / BPS_DENOMINATOR) as u64
}

/// Folds one price observation into the EWMA variance of returns per second (1e18 scale).
///
/// The squared simple return over `dt` is divided by `dt` to make it a per-second variance,
/// then blended with weight `alpha = dt / (tau + dt)`, where `tau = half_life / ln 2`. Weighting
/// by elapsed time keeps the estimate unbiased under the irregular sampling of on-chain trades
/// (RiskMetrics 1996 uses a fixed λ for evenly spaced days).
///
/// Returns the previous variance unchanged when there is no prior price or no time has passed.
pub fn update_ewma_variance(
    var_per_sec_1e18: u128,
    last_price: u64,
    last_ts: i64,
    price: u64,
    now: i64,
    half_life_secs: u32,
    samples: u32,
) -> u128 {
    if last_price == 0 || price == 0 || now <= last_ts {
        return var_per_sec_1e18;
    }
    let dt = (now - last_ts).min(MAX_VOL_SAMPLE_GAP_SECS) as u128;
    let diff = (price as i128 - last_price as i128).unsigned_abs();
    // Return scaled by 1e9, so its square is scaled by 1e18. Capped at 100% per sample.
    let r_1e9 = (diff.saturating_mul(1_000_000_000) / last_price as u128).min(1_000_000_000);
    let sample = r_1e9.saturating_mul(r_1e9) / dt;
    if samples == 0 {
        return sample;
    }
    // tau = half_life / ln 2 (1 / ln 2 = 1.442695...)
    let tau = (half_life_secs as u128).max(1) * 1_442_695 / 1_000_000;
    let alpha_1e6 = dt * 1_000_000 / (tau + dt);
    (var_per_sec_1e18.saturating_mul(1_000_000 - alpha_1e6) + sample.saturating_mul(alpha_1e6)) / 1_000_000
}

/// Open-interest cap in bps of TVL after volatility scaling:
/// `base × clamp(target_var / var, min_scale, 1)`. Until two observations exist the base applies.
pub fn vol_scaled_cap_bps(
    base_bps: u16,
    var_per_sec_1e18: u128,
    target_var_per_sec_1e18: u128,
    min_scale_bps: u16,
    samples: u32,
) -> u16 {
    if samples < 2 || var_per_sec_1e18 <= target_var_per_sec_1e18 || var_per_sec_1e18 == 0 {
        return base_bps;
    }
    let scale_bps = (target_var_per_sec_1e18.saturating_mul(BPS_DENOMINATOR) / var_per_sec_1e18)
        .max(min_scale_bps as u128)
        .min(BPS_DENOMINATOR);
    ((base_bps as u128) * scale_bps / BPS_DENOMINATOR) as u16
}

/// Entry price of a position grown from `(n1 @ p1)` by `(n2 @ p2)`, where `n` is notional in
/// USD. Units held are `n / p`, so the blended entry is `(n1 + n2) / (n1/p1 + n2/p2)`
/// = `(n1 + n2)·p1·p2 / (n1·p2 + n2·p1)`. Rounded against the trader: up for longs (a higher
/// entry lowers long PnL), down for shorts.
pub fn blend_entry_price(n1: u64, p1: u64, n2: u64, p2: u64, is_long: bool) -> Result<u64> {
    let num = (n1 as u128 + n2 as u128)
        .checked_mul(p1 as u128)
        .and_then(|v| v.checked_mul(p2 as u128))
        .ok_or(FlickPerpsError::MathOverflow)?;
    let den = (n1 as u128)
        .checked_mul(p2 as u128)
        .and_then(|a| (n2 as u128).checked_mul(p1 as u128).and_then(|b| a.checked_add(b)))
        .ok_or(FlickPerpsError::MathOverflow)?;
    require!(den > 0, FlickPerpsError::MathOverflow);
    let price = if is_long { ceil_div_u128(num, den)? } else { num / den };
    u64::try_from(price).map_err(|_| error!(FlickPerpsError::MathOverflow))
}

/// Funding snapshot for a grown position: the notional-weighted average of the two snapshots.
/// Funding owed is linear in `size × (cumulative − snapshot)`, so this keeps the total owed
/// exactly what the two parts would owe separately. Rounded against the trader: longs pay when
/// the index rises, so a lower snapshot costs them more (round down); shorts the opposite.
pub fn blend_entry_funding(n1: u64, f1: i128, n2: u64, f2: i128, is_long: bool) -> Result<i128> {
    let total = n1 as i128 + n2 as i128;
    require!(total > 0, FlickPerpsError::MathOverflow);
    let num = f1
        .checked_mul(n1 as i128)
        .and_then(|a| f2.checked_mul(n2 as i128).and_then(|b| a.checked_add(b)))
        .ok_or(FlickPerpsError::MathOverflow)?;
    Ok(if is_long { num.div_euclid(total) } else { -((-num).div_euclid(total)) })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fee_rounds_up_against_trader() {
        // 10 bps of 1 micro-USDC -> 0.001 micro-USDC -> rounds up to 1
        assert_eq!(compute_fee_ceil(1, 10).unwrap(), 1);
        // 10 bps of $50 (50_000_000) -> exact $0.05 (50_000)
        assert_eq!(compute_fee_ceil(50_000_000, 10).unwrap(), 50_000);
    }

    #[test]
    fn ackerer_funding_formula_matches_paper() {
        // Index = $100 (100_000_000), Mark = $101 (101_000_000) -> 1% premium
        // kappa = 125 bps/hr (0.0125/hr), dt = 3600s (1 hour)
        // Expected funding rate = 0.0125 * 0.01 = 0.000125 (1.25 bps/hr)
        // Scaled by 1e12: 125_000_000
        let delta = compute_funding_delta(100_000_000, 101_000_000, 125, 3_600).unwrap();
        assert_eq!(delta, 125_000_000);

        // On $10,000 notional (10_000_000_000), long pays $1.25 (1_250_000)
        let long_pay = compute_position_funding_payment(10_000_000_000, true, delta, 0).unwrap();
        assert_eq!(long_pay, 1_250_000);
        let short_pay = compute_position_funding_payment(10_000_000_000, false, delta, 0).unwrap();
        assert_eq!(short_pay, -1_250_000);
    }

    #[test]
    fn pnl_rounds_in_pool_favor() {
        // Long $100 notional at $3 -> exit $4 (+33.3333...%) -> profit rounds DOWN
        let profit = compute_pnl_pool_favored(100_000_000, 3_000_000, 4_000_000, true).unwrap();
        assert_eq!(profit, 33_333_333);

        // Long $100 notional at $3 -> exit $2 (-33.3333...%) -> loss rounds UP in magnitude
        let loss = compute_pnl_pool_favored(100_000_000, 3_000_000, 2_000_000, true).unwrap();
        assert_eq!(loss, -33_333_334);
    }

    #[test]
    fn liquidation_price_matches_worked_example() {
        // SOL = $200, 5x leverage (20% initial margin), 5% maintenance margin (500 bps)
        // Buffer = 20% - 5% = 15%
        // Long liq = $200 * 0.85 = $170.00
        // Short liq = $200 * 1.15 = $230.00
        assert_eq!(
            compute_liquidation_price(200_000_000, 5, 500, true).unwrap(),
            170_000_000
        );
        assert_eq!(
            compute_liquidation_price(200_000_000, 5, 500, false).unwrap(),
            230_000_000
        );

        // 10x leverage (10% initial margin), 5% MM -> buffer = 5%
        // Long liq = $200 * 0.95 = $190.00
        assert_eq!(
            compute_liquidation_price(200_000_000, 10, 500, true).unwrap(),
            190_000_000
        );
    }

    #[test]
    fn lvr_oi_cap_blocks_excess_exposure() {
        // Pool TVL = $100,000, max OI = 50% ($50,000)
        assert!(check_oi_cap(40_000_000_000, 10_000_000_000, 100_000_000_000, 5_000).is_ok());
        assert!(check_oi_cap(40_000_000_000, 10_000_000_001, 100_000_000_000, 5_000).is_err());
    }

    #[test]
    fn mark_price_skews_and_clamps() {
        // Index = $100, long_oi = 10k, short_oi = 0, skew_scale = 1M -> +1% = $101
        let mark = compute_mark_price(100_000_000, 10_000_000_000, 0, 1_000_000_000_000).unwrap();
        assert_eq!(mark, 101_000_000);

        // Huge skew clamps at +5% ($105)
        let clamped =
            compute_mark_price(100_000_000, 500_000_000_000, 0, 1_000_000_000_000).unwrap();
        assert_eq!(clamped, 105_000_000);
    }

    #[test]
    fn round_trip_self_skew_is_never_profitable() {
        // Open $100k long at post-open OI -> pays skew premium above index
        let entry = compute_mark_price(100_000_000, 100_000_000_000, 0, 1_000_000_000_000).unwrap();
        // Immediately close at post-close OI (0) -> exits at index price
        let exit = compute_mark_price(100_000_000, 0, 0, 1_000_000_000_000).unwrap();
        let pnl = compute_pnl_pool_favored(100_000_000_000, entry, exit, true).unwrap();
        assert!(pnl <= 0, "round-trip self-skew must never yield positive PnL, got {}", pnl);
    }

    #[test]
    fn confidence_band_round_trip_never_profitable() {
        // Long opens at price + conf ($100.50), immediately closes at price - conf ($99.50)
        let long_entry = compute_execution_price_with_conf(100_000_000, 500_000, true).unwrap();
        let long_exit = compute_execution_price_with_conf(100_000_000, 500_000, false).unwrap();
        let long_pnl = compute_pnl_pool_favored(50_000_000, long_entry, long_exit, true).unwrap();
        assert!(long_pnl < 0);

        // Short opens at price - conf ($99.50), immediately closes at price + conf ($100.50)
        let short_entry = compute_execution_price_with_conf(100_000_000, 500_000, false).unwrap();
        let short_exit = compute_execution_price_with_conf(100_000_000, 500_000, true).unwrap();
        let short_pnl = compute_pnl_pool_favored(50_000_000, short_entry, short_exit, false).unwrap();
        assert!(short_pnl < 0);
    }

    #[test]
    fn insurance_share_is_twenty_percent_floor() {
        assert_eq!(insurance_share(1_000), 200);
        assert_eq!(insurance_share(9), 1);
        assert_eq!(insurance_share(4), 0);
    }

    #[test]
    fn ewma_first_sample_is_the_sample() {
        // 1% move over 60s: r² = 1e-4, per second ≈ 1.667e-6 → 1.667e12 at 1e18 scale.
        let v = update_ewma_variance(0, 100_000_000, 0, 101_000_000, 60, 3_600, 0);
        assert_eq!(v, 10_000_000u128 * 10_000_000 / 60);
    }

    #[test]
    fn ewma_weights_by_elapsed_time() {
        let base = 1_000_000_000_000u128;
        // A flat price pulls variance down; a longer gap pulls it down more.
        let short = update_ewma_variance(base, 100_000_000, 0, 100_000_000, 60, 3_600, 5);
        let long = update_ewma_variance(base, 100_000_000, 0, 100_000_000, 3_600, 3_600, 5);
        assert!(short < base && long < short);
        // One half-life later about half remains (tau-based alpha: 1 - 1/(1+ln2) ≈ 0.59 left at dt = half-life).
        assert!(long > base / 2 && long < base * 6 / 10);
    }

    #[test]
    fn ewma_ignores_no_time_or_no_prior() {
        assert_eq!(update_ewma_variance(7, 0, 0, 100, 10, 3_600, 3), 7);
        assert_eq!(update_ewma_variance(7, 100, 10, 101, 10, 3_600, 3), 7);
    }

    #[test]
    fn vol_cap_scales_inverse_to_variance_with_floor() {
        let t = DEFAULT_TARGET_VAR_PER_SEC_1E18;
        assert_eq!(vol_scaled_cap_bps(5_000, t / 2, t, 2_500, 10), 5_000); // calm: full base
        assert_eq!(vol_scaled_cap_bps(5_000, t * 2, t, 2_500, 10), 2_500); // 2x var: half
        assert_eq!(vol_scaled_cap_bps(5_000, t * 100, t, 2_500, 10), 1_250); // floored at 25%
        assert_eq!(vol_scaled_cap_bps(5_000, t * 100, t, 2_500, 1), 5_000); // not warmed up
    }

    #[test]
    fn blended_entry_matches_units_math() {
        // $100 at 100 (1 unit) + $200 at 200 (1 unit) = $300 for 2 units → 150.
        let p = blend_entry_price(100_000_000, 100_000_000, 200_000_000, 200_000_000, true).unwrap();
        assert_eq!(p, 150_000_000);
        // Same side, same price: unchanged.
        assert_eq!(blend_entry_price(5, 7_000_000, 9, 7_000_000, false).unwrap(), 7_000_000);
    }

    #[test]
    fn blended_entry_rounds_against_trader() {
        let up = blend_entry_price(1, 3, 1, 4, true).unwrap();
        let down = blend_entry_price(1, 3, 1, 4, false).unwrap();
        assert!(up >= down && up - down <= 1);
    }

    #[test]
    fn blended_funding_is_weighted_and_rounded_against_trader() {
        assert_eq!(blend_entry_funding(1, 10, 3, 30, true).unwrap(), 25);
        assert_eq!(blend_entry_funding(1, 0, 2, 1, true).unwrap(), 0); // 2/3 → down for long
        assert_eq!(blend_entry_funding(1, 0, 2, 1, false).unwrap(), 1); // 2/3 → up for short
        assert_eq!(blend_entry_funding(1, -10, 1, -11, true).unwrap(), -11); // -10.5 → down
    }
}
