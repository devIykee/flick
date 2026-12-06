use anchor_lang::prelude::*;

/// Error codes emitted by `flick_perps`.
#[error_code]
pub enum FlickPerpsError {
    /// Checked integer arithmetic overflowed or underflowed.
    #[msg("Math overflow or underflow")]
    MathOverflow,

    /// Requested leverage is outside the allowed [1, MAX_LEVERAGE] range.
    #[msg("Invalid leverage: must be between 1x and 10x")]
    InvalidLeverage,

    /// Collateral amount must be strictly positive.
    #[msg("Collateral must be greater than zero")]
    ZeroCollateral,

    /// Requested notional would exceed the market's LVR open-interest cap (% of pool TVL).
    #[msg("Open interest cap exceeded for this market")]
    OpenInterestCapExceeded,

    /// Pyth oracle account is not owned by the Pyth Solana Receiver program.
    #[msg("Invalid Pyth oracle account owner")]
    InvalidOracleOwner,

    /// Pyth price account data could not be deserialized or has an invalid discriminator.
    #[msg("Invalid Pyth price account data")]
    InvalidOracleAccount,

    /// Pyth price feed ID does not match the market's configured feed ID.
    #[msg("Pyth feed ID mismatch")]
    OracleFeedMismatch,

    /// Pyth price is older than MAX_ORACLE_AGE_SECS (30s). Triggers "price paused" in UI.
    #[msg("Oracle price is stale (> 30s old)")]
    OraclePriceStale,

    /// Pyth confidence interval exceeds MAX_ORACLE_CONF_BPS (1% of price). Triggers "price paused".
    #[msg("Oracle confidence interval too wide (> 1% of price)")]
    OracleConfidenceTooWide,

    /// Pyth price is non-positive or exponent cannot be normalized to 1e6.
    #[msg("Oracle price is non-positive or out of range")]
    InvalidOraclePrice,

    /// Position equity is still above maintenance margin and cannot be liquidated.
    #[msg("Position is healthy and cannot be liquidated")]
    PositionHealthy,

    /// Caller is not authorized to perform this admin action.
    #[msg("Unauthorized caller")]
    Unauthorized,

    /// Market is paused by admin.
    #[msg("Market is paused")]
    MarketPaused,

    /// Pool vault has insufficient free liquidity to cover the payout.
    #[msg("Insufficient pool liquidity")]
    InsufficientPoolLiquidity,
}
