use anchor_lang::prelude::*;

/// PDA seed for the global shared liquidity pool.
pub const POOL_SEED: &[u8] = b"pool";

/// PDA seed for the pool's USDC collateral vault.
pub const VAULT_SEED: &[u8] = b"vault";

/// PDA seed for a perpetual market account.
pub const MARKET_SEED: &[u8] = b"market";

/// PDA seed for a trader's open position in a market.
pub const POSITION_SEED: &[u8] = b"position";

/// Global shared liquidity pool backing all `flick_perps` markets.
///
/// Traders take leveraged positions against this shared pool (counterparty LP model).
/// Pool LVR exposure is bounded via per-market OI caps (% of `total_liquidity`).
#[account]
#[derive(InitSpace)]
pub struct Pool {
    /// Admin authority that can create markets and pause trading.
    pub authority: Pubkey,
    /// SPL collateral mint (mock USDC on devnet, 6 decimals).
    pub collateral_mint: Pubkey,
    /// PDA-owned token vault holding pool + trader collateral.
    pub vault: Pubkey,
    /// Pool LP liquidity (TVL) in collateral micro-units (1e6), excluding trader margin.
    pub total_liquidity: u64,
    /// Trading fee in basis points applied on open and close (e.g. 10 = 0.10%).
    pub fee_bps: u16,
    /// Cumulative fees collected into the pool vault.
    pub cumulative_fees: u64,
    /// PDA bump seed.
    pub bump: u8,
    /// Vault PDA bump seed.
    pub vault_bump: u8,
}

/// Perpetual market configuration and live OI/funding state.
#[account]
#[derive(InitSpace)]
pub struct Market {
    /// Unique numeric market identifier (0 = SOL, 1 = BTC, 2 = ETH, ...).
    pub market_id: u16,
    /// Short ticker symbol (UTF-8, e.g. "SOL").
    #[max_len(12)]
    pub symbol: String,
    /// Pyth price feed ID (32 bytes).
    pub pyth_feed_id: [u8; 32],
    /// Maximum open interest per side as bps of pool TVL (LVR cap, e.g. 5000 = 50%).
    pub max_oi_bps_of_tvl: u16,
    /// Maintenance margin threshold in bps of notional (e.g. 500 = 5%).
    pub maintenance_margin_bps: u16,
    /// Liquidation reward paid to permissionless liquidator in bps of notional (e.g. 50 = 0.5%).
    pub liquidation_reward_bps: u16,
    /// Ackerer et al. funding intensity `kappa` in bps per hour (e.g. 125 = 0.0125/hr).
    pub kappa_bps_per_hour: u64,
    /// Virtual depth scale (in USDC 1e6) for computing mark-price skew from net OI.
    pub skew_scale: u64,
    /// Total open long notional in USDC (1e6).
    pub long_oi: u64,
    /// Total open short notional in USDC (1e6).
    pub short_oi: u64,
    /// Cumulative funding index for longs, scaled by 1e12.
    pub cumulative_funding_long: i128,
    /// Last Unix timestamp when funding was accrued.
    pub last_funding_ts: i64,
    /// Total count of long swipes (real on-chain sentiment metric).
    pub long_count: u64,
    /// Total count of short swipes (real on-chain sentiment metric).
    pub short_count: u64,
    /// Emergency pause flag.
    pub paused: bool,
    /// PDA bump seed.
    pub bump: u8,
}

/// A trader's net leveraged position in one market, one PDA per `(market, owner)`.
/// Same-side swipes add to it; an opposite-side swipe settles it and opens the new side.
#[account]
#[derive(InitSpace)]
pub struct Position {
    /// Trader wallet owning this position.
    pub owner: Pubkey,
    /// Market PDA this position belongs to.
    pub market: Pubkey,
    /// Direction: `true` = long, `false` = short.
    pub is_long: bool,
    /// Margin collateral deposited by trader in USDC (1e6), net of opening fee.
    pub collateral: u64,
    /// Notional position size in USDC (1e6) = `collateral_gross * leverage`.
    pub size_notional: u64,
    /// Leverage multiplier (`1..=10`).
    pub leverage: u8,
    /// Execution entry mark price in 1e6 USD.
    pub entry_price: u64,
    /// Market `cumulative_funding_long` snapshot at entry.
    pub entry_funding: i128,
    /// Unix timestamp when the position was opened.
    pub opened_at: i64,
    /// PDA bump seed.
    pub bump: u8,
}

/// PDA seed for the pool's insurance fund.
pub const INSURANCE_SEED: &[u8] = b"insurance";

/// PDA seed for a market's volatility state.
pub const RISK_SEED: &[u8] = b"risk";

/// PDA seed for a position's take-profit / stop-loss order.
pub const TRIGGER_SEED: &[u8] = b"trigger";

/// Insurance fund: an accounting bucket inside the pool vault, funded by a share of every fee.
///
/// It absorbs shortfalls before LPs do: a liquidation or close whose equity is below zero
/// (the pool collected less than mark-to-market), and a winner's payout above what LP
/// liquidity can cover. Order follows the standard liquidate → insurance → socialize layering
/// (Chitra 2025, "Autodeleveraging: Impossibilities and Optimization").
#[account]
#[derive(InitSpace)]
pub struct Insurance {
    /// Balance held for shortfalls, in collateral micro-units. Part of `vault.amount`,
    /// never part of `pool.total_liquidity`.
    pub balance: u64,
    /// Lifetime amount paid out to cover shortfalls.
    pub total_covered: u64,
    /// PDA bump seed.
    pub bump: u8,
}

/// Per-market realized volatility, used to scale the open-interest cap.
///
/// Pool LVR grows with variance (Milionis et al. 2022), so the cap shrinks with variance:
/// `cap = base × clamp(target_var / var, min_scale, 1)`, the inverse-variance scaling of
/// Moreira & Muir (2017). Variance is an exponentially weighted moving average of squared
/// returns per second (RiskMetrics 1996), updated on every oracle read and decayed by elapsed
/// time so irregular sampling does not bias it.
#[account]
#[derive(InitSpace)]
pub struct MarketRisk {
    /// Market this state belongs to.
    pub market: Pubkey,
    /// EWMA variance of returns per second, scaled by 1e18.
    pub var_per_sec_1e18: u128,
    /// Index price at the last update (1e6 USD).
    pub last_price: u64,
    /// Unix time of the last update.
    pub last_ts: i64,
    /// Number of updates folded in (cap scaling waits for 2).
    pub samples: u32,
    /// Variance per second (1e18) at which the cap is at its full base.
    pub target_var_per_sec_1e18: u128,
    /// EWMA half-life in seconds.
    pub half_life_secs: u32,
    /// Floor on the cap scale in bps (2500 = the cap never drops below 25% of base).
    pub min_cap_scale_bps: u16,
    /// PDA bump seed.
    pub bump: u8,
}

/// Take-profit / stop-loss order on a position, executable by anyone once the index crosses.
#[account]
#[derive(InitSpace)]
pub struct TriggerOrder {
    /// Position owner (receives the payout and both rents).
    pub owner: Pubkey,
    /// Position PDA this order closes.
    pub position: Pubkey,
    /// Market of that position.
    pub market: Pubkey,
    /// `position.opened_at` when the order was set. A flip or a reopen changes it, which voids
    /// the order, so an order can never close a different position than the one it was set on.
    pub position_opened_at: i64,
    /// Close when the index reaches this price in the position's favour (0 = off), 1e6 USD.
    pub take_profit_price: u64,
    /// Close when the index reaches this price against the position (0 = off), 1e6 USD.
    pub stop_loss_price: u64,
    /// PDA bump seed.
    pub bump: u8,
}
