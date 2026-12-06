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

/// An individual trader's open leveraged perpetual position.
/// One active position per `(market, owner)` PDA.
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
