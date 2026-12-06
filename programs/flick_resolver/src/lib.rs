//! `flick_resolver` — permissionless Pyth oracle adapter for `$PREDICT` pm-AMM markets.
//!
//! Markets created on the live `$PREDICT` pm-AMM (`GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`)
//! with a `ResolverConfig` PDA as their `authority` are resolved permissionlessly at expiry
//! by reading a validated Pyth `PriceUpdateV2` account (`age <= 30s`, `conf / price <= 1%`)
//! and CPIing into `pm_amm::resolve_market`.

use anchor_lang::prelude::*;
use anchor_lang::solana_program::{
    instruction::{AccountMeta, Instruction},
    program::invoke_signed,
};

declare_id!("8Vy8RbpiB43MSSsg38ekXz9FH7GnaBjv5TVoMiH9UzDj");

/// Live `$PREDICT` pm-AMM program ID on Solana devnet & mainnet.
/// Source: https://predict-pm-amm.dev and `@pm-amm/sdk@0.2.0`.
pub const PM_AMM_PROGRAM_ID: Pubkey = pubkey!("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");

/// Anchor discriminator for `pm_amm::resolve_market` from `@pm-amm/sdk@0.2.0` IDL.
pub const PM_AMM_RESOLVE_DISCRIMINATOR: [u8; 8] = [155, 23, 80, 173, 46, 74, 23, 239];

/// Pyth Solana Receiver program ID on devnet and mainnet.
pub const PYTH_RECEIVER_PROGRAM_ID: Pubkey =
    pubkey!("rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ");

/// Anchor discriminator for Pyth `PriceUpdateV2`.
pub const PRICE_UPDATE_V2_DISCRIMINATOR: [u8; 8] = [34, 241, 35, 99, 157, 126, 244, 205];

/// Maximum Pyth price age in seconds (non-negotiable spec requirement).
pub const MAX_ORACLE_AGE_SECS: i64 = 30;

/// Maximum Pyth confidence width in bps of price (100 bps = 1%).
pub const MAX_ORACLE_CONF_BPS: u128 = 100;

/// Basis points denominator.
pub const BPS_DENOMINATOR: u128 = 10_000;

/// Target fixed-point exponent (-6, matching 1e6 USD).
pub const TARGET_PRICE_EXPONENT: i32 = -6;

/// PDA seed for `ResolverConfig`.
pub const RESOLVER_SEED: &[u8] = b"resolver";

/// Anchor discriminator size in bytes.
const DISCRIMINATOR_LEN: usize = 8;

/// Minimum length for `Full`-verified `PriceUpdateV2`.
const MIN_FULL_PRICE_UPDATE_LEN: usize = 8 + 32 + 1 + 84 + 8;

/// Winning side enum matching `pm_amm::Side` Borsh serialization (0 = Yes, 1 = No).
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Debug, PartialEq, Eq)]
pub enum WinningSide {
    Yes = 0,
    No = 1,
}

#[program]
pub mod flick_resolver {
    use super::*;

    /// Registers a Pyth strike/expiry resolution rule for a `$PREDICT` pm-AMM market.
    ///
    /// - **Who can call:** Market creator (pays rent for `ResolverConfig` PDA).
    /// - **Checks:** `strike_price > 0`, `expiry_ts > now`.
    pub fn register_market(
        ctx: Context<RegisterMarket>,
        pm_amm_market: Pubkey,
        pyth_feed_id: [u8; 32],
        strike_price: u64,
        expiry_ts: i64,
    ) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        require!(strike_price > 0, FlickResolverError::InvalidStrike);
        require!(expiry_ts > now, FlickResolverError::InvalidExpiry);

        let config = &mut ctx.accounts.resolver_config;
        config.pm_amm_market = pm_amm_market;
        config.pyth_feed_id = pyth_feed_id;
        config.strike_price = strike_price;
        config.expiry_ts = expiry_ts;
        config.resolved = false;
        config.winning_side = 0;
        config.resolved_price = 0;
        config.bump = ctx.bumps.resolver_config;
        Ok(())
    }

    /// Permissionlessly resolves the linked `$PREDICT` pm-AMM market at or after expiry
    /// using a validated Pyth `PriceUpdateV2` price feed.
    ///
    /// - **Who can call:** Anyone once `Clock::unix_timestamp >= config.expiry_ts`.
    /// - **Checks:** Not yet resolved, `now >= expiry_ts`, Pyth owner + Full verification +
    ///   feed ID match + `age <= 30s` + `conf / price <= 1%`, `pm_amm_program` ID match.
    pub fn resolve_with_pyth(ctx: Context<ResolveWithPyth>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let config = &mut ctx.accounts.resolver_config;

        require!(!config.resolved, FlickResolverError::AlreadyResolved);
        require!(now >= config.expiry_ts, FlickResolverError::MarketNotExpired);
        require_keys_eq!(
            ctx.accounts.pm_amm_program.key(),
            PM_AMM_PROGRAM_ID,
            FlickResolverError::InvalidPmAmmProgram
        );
        require_keys_eq!(
            *ctx.accounts.pyth_price.owner,
            PYTH_RECEIVER_PROGRAM_ID,
            FlickResolverError::InvalidOracleOwner
        );

        let data = ctx
            .accounts
            .pyth_price
            .try_borrow_data()
            .map_err(|_| error!(FlickResolverError::InvalidOracleAccount))?;
        let pyth_price = parse_pyth_price(&data, &config.pyth_feed_id, now)?;

        let outcome = evaluate_outcome(pyth_price, config.strike_price);

        // CPI into `$PREDICT` pm-AMM `resolve_market(winning_side)` signed by `resolver_config` PDA.
        let mut ix_data = Vec::with_capacity(9);
        ix_data.extend_from_slice(&PM_AMM_RESOLVE_DISCRIMINATOR);
        ix_data.push(outcome as u8);

        let cpi_ix = Instruction {
            program_id: PM_AMM_PROGRAM_ID,
            accounts: vec![
                AccountMeta::new_readonly(config.key(), true),
                AccountMeta::new(ctx.accounts.pm_amm_market.key(), false),
            ],
            data: ix_data,
        };

        let market_key = config.pm_amm_market;
        let signer_seeds: &[&[u8]] = &[RESOLVER_SEED, market_key.as_ref(), &[config.bump]];

        invoke_signed(
            &cpi_ix,
            &[
                config.to_account_info(),
                ctx.accounts.pm_amm_market.to_account_info(),
            ],
            &[signer_seeds],
        )?;

        config.resolved = true;
        config.winning_side = outcome as u8;
        config.resolved_price = pyth_price;

        emit!(PredictionResolved {
            pm_amm_market: market_key,
            resolved_price: pyth_price,
            strike_price: config.strike_price,
            winning_side: outcome as u8,
            timestamp: now,
        });

        Ok(())
    }
}

/// Pure outcome predicate: `YES` if `price >= strike_price`, else `NO`.
pub fn evaluate_outcome(price: u64, strike_price: u64) -> WinningSide {
    if price >= strike_price {
        WinningSide::Yes
    } else {
        WinningSide::No
    }
}

/// Parses and validates a Pyth `PriceUpdateV2` buffer, returning normalized 1e6 USD price.
pub fn parse_pyth_price(
    data: &[u8],
    expected_feed_id: &[u8; 32],
    now_ts: i64,
) -> Result<u64> {
    if data.len() < MIN_FULL_PRICE_UPDATE_LEN
        || data[0..8] != PRICE_UPDATE_V2_DISCRIMINATOR
        || data[40] != 1
    {
        return err!(FlickResolverError::InvalidOracleAccount);
    }

    let m = 41usize;
    let feed_id: [u8; 32] = data[m..m + 32]
        .try_into()
        .map_err(|_| error!(FlickResolverError::InvalidOracleAccount))?;
    if &feed_id != expected_feed_id {
        return err!(FlickResolverError::OracleFeedMismatch);
    }

    let raw_price = i64::from_le_bytes(
        data[m + 32..m + 40]
            .try_into()
            .map_err(|_| error!(FlickResolverError::InvalidOracleAccount))?,
    );
    let raw_conf = u64::from_le_bytes(
        data[m + 40..m + 48]
            .try_into()
            .map_err(|_| error!(FlickResolverError::InvalidOracleAccount))?,
    );
    let exponent = i32::from_le_bytes(
        data[m + 48..m + 52]
            .try_into()
            .map_err(|_| error!(FlickResolverError::InvalidOracleAccount))?,
    );
    let publish_time = i64::from_le_bytes(
        data[m + 52..m + 60]
            .try_into()
            .map_err(|_| error!(FlickResolverError::InvalidOracleAccount))?,
    );

    if raw_price <= 0 {
        return err!(FlickResolverError::InvalidOraclePrice);
    }
    let age = now_ts
        .checked_sub(publish_time)
        .ok_or(FlickResolverError::MathOverflow)?;
    if age > MAX_ORACLE_AGE_SECS || age < -5 {
        return err!(FlickResolverError::OraclePriceStale);
    }

    let p = raw_price as u128;
    let c = raw_conf as u128;
    if c.checked_mul(BPS_DENOMINATOR)
        .ok_or(FlickResolverError::MathOverflow)?
        > p.checked_mul(MAX_ORACLE_CONF_BPS)
            .ok_or(FlickResolverError::MathOverflow)?
    {
        return err!(FlickResolverError::OracleConfidenceTooWide);
    }

    let diff = exponent
        .checked_sub(TARGET_PRICE_EXPONENT)
        .ok_or(FlickResolverError::InvalidOraclePrice)?;
    let scaled = if diff >= 0 {
        p.checked_mul(
            10u128
                .checked_pow(diff as u32)
                .ok_or(FlickResolverError::MathOverflow)?,
        )
        .ok_or(FlickResolverError::MathOverflow)?
    } else {
        p.checked_div(
            10u128
                .checked_pow((-diff) as u32)
                .ok_or(FlickResolverError::MathOverflow)?,
        )
        .ok_or(FlickResolverError::MathOverflow)?
    };
    u64::try_from(scaled).map_err(|_| error!(FlickResolverError::MathOverflow))
}

/// On-chain configuration binding a `$PREDICT` pm-AMM market to a Pyth strike/expiry rule.
#[account]
#[derive(InitSpace)]
pub struct ResolverConfig {
    /// Target `$PREDICT` pm-AMM market PDA.
    pub pm_amm_market: Pubkey,
    /// Pyth feed ID checked at resolution.
    pub pyth_feed_id: [u8; 32],
    /// Strike price in 1e6 USD (YES if `pyth_price >= strike_price`).
    pub strike_price: u64,
    /// Unix timestamp after which anyone can resolve the market.
    pub expiry_ts: i64,
    /// Whether `resolve_with_pyth` has already succeeded.
    pub resolved: bool,
    /// Winning side (`0` = Yes, `1` = No).
    pub winning_side: u8,
    /// Normalized 1e6 Pyth price recorded at resolution.
    pub resolved_price: u64,
    /// PDA bump seed.
    pub bump: u8,
}

#[derive(Accounts)]
#[instruction(pm_amm_market: Pubkey)]
pub struct RegisterMarket<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,

    #[account(
        init,
        payer = payer,
        space = DISCRIMINATOR_LEN + ResolverConfig::INIT_SPACE,
        seeds = [RESOLVER_SEED, pm_amm_market.as_ref()],
        bump,
    )]
    pub resolver_config: Account<'info, ResolverConfig>,

    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct ResolveWithPyth<'info> {
    #[account(
        mut,
        seeds = [RESOLVER_SEED, resolver_config.pm_amm_market.as_ref()],
        bump = resolver_config.bump,
    )]
    pub resolver_config: Account<'info, ResolverConfig>,

    /// CHECK: Target pm-AMM market verified against `resolver_config.pm_amm_market`.
    #[account(
        mut,
        constraint = pm_amm_market.key() == resolver_config.pm_amm_market @ FlickResolverError::MarketMismatch,
    )]
    pub pm_amm_market: UncheckedAccount<'info>,

    /// CHECK: Pyth `PriceUpdateV2` verified in `parse_pyth_price` and owner check.
    pub pyth_price: UncheckedAccount<'info>,

    /// CHECK: Verified against `PM_AMM_PROGRAM_ID`.
    pub pm_amm_program: UncheckedAccount<'info>,
}

#[event]
pub struct PredictionResolved {
    pub pm_amm_market: Pubkey,
    pub resolved_price: u64,
    pub strike_price: u64,
    pub winning_side: u8,
    pub timestamp: i64,
}

#[error_code]
pub enum FlickResolverError {
    #[msg("Strike price must be positive")]
    InvalidStrike,
    #[msg("Expiry timestamp must be in the future")]
    InvalidExpiry,
    #[msg("Market already resolved")]
    AlreadyResolved,
    #[msg("Market has not expired yet")]
    MarketNotExpired,
    #[msg("Invalid pm-AMM program ID")]
    InvalidPmAmmProgram,
    #[msg("pm-AMM market key mismatch")]
    MarketMismatch,
    #[msg("Invalid Pyth oracle account owner")]
    InvalidOracleOwner,
    #[msg("Invalid Pyth price account data")]
    InvalidOracleAccount,
    #[msg("Pyth feed ID mismatch")]
    OracleFeedMismatch,
    #[msg("Oracle price is stale (> 30s)")]
    OraclePriceStale,
    #[msg("Oracle confidence interval too wide (> 1%)")]
    OracleConfidenceTooWide,
    #[msg("Oracle price is non-positive")]
    InvalidOraclePrice,
    #[msg("Math overflow")]
    MathOverflow,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn outcome_at_and_below_strike() {
        assert_eq!(evaluate_outcome(200_000_000, 200_000_000), WinningSide::Yes);
        assert_eq!(evaluate_outcome(200_000_001, 200_000_000), WinningSide::Yes);
        assert_eq!(evaluate_outcome(199_999_999, 200_000_000), WinningSide::No);
    }
}
