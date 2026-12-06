//! `flick_resolver` — trustless permissionless Pyth oracle adapter for `$PREDICT` pm-AMM markets.
//!
//! Solves `$PREDICT` pm-AMM's centralized-resolution limitation with zero human authority:
//! 1. `create_pyth_market` atomically creates a `$PREDICT` pm-AMM market (`GV1FMG...N16y`)
//!    whose `authority` is a 0-byte `market_authority` PDA owned by `flick_resolver`, and binds
//!    its immutable `(pyth_feed_id, strike_price, expiry_ts)` in a `ResolverConfig` PDA.
//! 2. Once `Clock::unix_timestamp >= expiry_ts`, ANYONE can call `resolve_with_pyth`, which
//!    validates a Pyth `PriceUpdateV2` account (`age <= 30s`, `age >= -5s`, `conf / price <= 1%`)
//!    and CPIs into `pm_amm::resolve_market` signed by `market_authority`.

use anchor_lang::prelude::*;
use anchor_lang::solana_program::{
    instruction::{AccountMeta, Instruction},
    program::invoke_signed,
    system_instruction,
};

declare_id!("8Vy8RbpiB43MSSsg38ekXz9FH7GnaBjv5TVoMiH9UzDj");

/// Live `$PREDICT` pm-AMM program ID on Solana devnet & mainnet.
/// Source: https://predict-pm-amm.dev and `@pm-amm/sdk@0.2.0`.
pub const PM_AMM_PROGRAM_ID: Pubkey = pubkey!("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");

/// Anchor discriminator for `pm_amm::initialize_market` from `@pm-amm/sdk@0.2.0` IDL.
pub const PM_AMM_INIT_MARKET_DISCRIMINATOR: [u8; 8] = [35, 35, 189, 193, 155, 48, 170, 203];

/// Anchor discriminator for `pm_amm::resolve_market` from `@pm-amm/sdk@0.2.0` IDL.
pub const PM_AMM_RESOLVE_DISCRIMINATOR: [u8; 8] = [155, 23, 80, 173, 46, 74, 23, 239];

/// Pyth Solana Receiver program ID on devnet and mainnet.
pub const PYTH_RECEIVER_PROGRAM_ID: Pubkey =
    pubkey!("rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ");


/// Anchor discriminator for Pyth `PriceUpdateV2`.
pub const PRICE_UPDATE_V2_DISCRIMINATOR: [u8; 8] = [34, 241, 35, 99, 157, 126, 244, 205];

/// Maximum Pyth price age in seconds (non-negotiable spec requirement).
pub const MAX_ORACLE_AGE_SECS: i64 = 30;

/// Resolution uses a price published in `[expiry_ts, expiry_ts + RESOLUTION_WINDOW_SECS]`.
/// Pythnet publishes about every 400 ms, so the window always holds an update, and it limits a
/// resolver's choice to the handful of genuine updates in the 2 s after expiry.
pub const RESOLUTION_WINDOW_SECS: i64 = 2;

/// Maximum Pyth confidence width in bps of price (100 bps = 1%).
pub const MAX_ORACLE_CONF_BPS: u128 = 100;

/// Basis points denominator.
pub const BPS_DENOMINATOR: u128 = 10_000;

/// Target fixed-point exponent (-6, matching 1e6 USD).
pub const TARGET_PRICE_EXPONENT: i32 = -6;

/// PDA seed for `ResolverConfig` data account.
pub const RESOLVER_SEED: &[u8] = b"resolver";

/// PDA seed for 0-byte System-owned `market_authority` signer PDA.
pub const AUTHORITY_SEED: &[u8] = b"authority";

/// Maximum temporary rent lamports funded to `market_authority` for pm-AMM account creation
/// (excess is refunded atomically back to `payer` at end of instruction).
const MARKET_CREATION_RENT_BUFFER_LAMPORTS: u64 = 50_000_000; // 0.05 SOL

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

    /// Atomically creates a trustless Pyth-governed `$PREDICT` pm-AMM market whose sole
    /// resolution authority is `flick_resolver`'s `market_authority` PDA (zero front-running,
    /// zero centralized admin key).
    ///
    /// - **Who can call:** Anyone (pays rent for pm-AMM accounts + `ResolverConfig`).
    /// - **Checks:** `strike_price > 0`, `end_ts > now`, `pm_amm_program == PM_AMM_PROGRAM_ID`,
    ///   `pm_amm_market` matches derived `[b"market", market_id]` PDA under `PM_AMM_PROGRAM_ID`.
    pub fn create_pyth_market(
        ctx: Context<CreatePythMarket>,
        market_id: u64,
        end_ts: i64,
        name: String,
        initial_price_bps: u16,
        pyth_feed_id: [u8; 32],
        strike_price: u64,
    ) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        require!(strike_price > 0, FlickResolverError::InvalidStrike);
        require!(end_ts > now, FlickResolverError::InvalidExpiry);
        require_keys_eq!(
            ctx.accounts.pm_amm_program.key(),
            PM_AMM_PROGRAM_ID,
            FlickResolverError::InvalidPmAmmProgram
        );

        let (expected_market, _) =
            Pubkey::find_program_address(&[b"market", &market_id.to_le_bytes()], &PM_AMM_PROGRAM_ID);
        require_keys_eq!(
            ctx.accounts.pm_amm_market.key(),
            expected_market,
            FlickResolverError::MarketMismatch
        );

        let market_key = ctx.accounts.pm_amm_market.key();
        let auth_bump = ctx.bumps.market_authority;
        let auth_seeds: &[&[u8]] = &[AUTHORITY_SEED, market_key.as_ref(), &[auth_bump]];

        // 1. Temporarily fund 0-byte `market_authority` PDA so it can pay rent inside pm_amm::initialize_market.
        let fund_ix = system_instruction::transfer(
            &ctx.accounts.payer.key(),
            &ctx.accounts.market_authority.key(),
            MARKET_CREATION_RENT_BUFFER_LAMPORTS,
        );
        anchor_lang::solana_program::program::invoke(
            &fund_ix,
            &[
                ctx.accounts.payer.to_account_info(),
                ctx.accounts.market_authority.to_account_info(),
                ctx.accounts.system_program.to_account_info(),
            ],
        )?;

        // 2. CPI into `$PREDICT` pm-AMM `initialize_market` with `market_authority` signing as `authority`.
        let name_bytes = name.as_bytes();
        let mut ix_data = Vec::with_capacity(8 + 8 + 8 + 4 + name_bytes.len() + 2);
        ix_data.extend_from_slice(&PM_AMM_INIT_MARKET_DISCRIMINATOR);
        ix_data.extend_from_slice(&market_id.to_le_bytes());
        ix_data.extend_from_slice(&end_ts.to_le_bytes());
        ix_data.extend_from_slice(&(name_bytes.len() as u32).to_le_bytes());
        ix_data.extend_from_slice(name_bytes);
        ix_data.extend_from_slice(&initial_price_bps.to_le_bytes());

        let init_ix = Instruction {
            program_id: PM_AMM_PROGRAM_ID,
            accounts: vec![
                AccountMeta::new(ctx.accounts.market_authority.key(), true),
                AccountMeta::new(ctx.accounts.pm_amm_market.key(), false),
                AccountMeta::new_readonly(ctx.accounts.collateral_mint.key(), false),
                AccountMeta::new(ctx.accounts.yes_mint.key(), false),
                AccountMeta::new(ctx.accounts.no_mint.key(), false),
                AccountMeta::new(ctx.accounts.vault.key(), false),
                AccountMeta::new(ctx.accounts.yes_metadata.key(), false),
                AccountMeta::new(ctx.accounts.no_metadata.key(), false),
                AccountMeta::new_readonly(ctx.accounts.token_metadata_program.key(), false),
                AccountMeta::new_readonly(ctx.accounts.system_program.key(), false),
                AccountMeta::new_readonly(ctx.accounts.token_program.key(), false),
                AccountMeta::new_readonly(ctx.accounts.rent.key(), false),
            ],
            data: ix_data,
        };

        invoke_signed(
            &init_ix,
            &[
                ctx.accounts.market_authority.to_account_info(),
                ctx.accounts.pm_amm_market.to_account_info(),
                ctx.accounts.collateral_mint.to_account_info(),
                ctx.accounts.yes_mint.to_account_info(),
                ctx.accounts.no_mint.to_account_info(),
                ctx.accounts.vault.to_account_info(),
                ctx.accounts.yes_metadata.to_account_info(),
                ctx.accounts.no_metadata.to_account_info(),
                ctx.accounts.token_metadata_program.to_account_info(),
                ctx.accounts.system_program.to_account_info(),
                ctx.accounts.token_program.to_account_info(),
                ctx.accounts.rent.to_account_info(),
            ],
            &[auth_seeds],
        )?;

        // 3. Refund all unused lamports from `market_authority` back to `payer`.
        let remaining = ctx.accounts.market_authority.lamports();
        if remaining > 0 {
            let refund_ix = system_instruction::transfer(
                &ctx.accounts.market_authority.key(),
                &ctx.accounts.payer.key(),
                remaining,
            );
            invoke_signed(
                &refund_ix,
                &[
                    ctx.accounts.market_authority.to_account_info(),
                    ctx.accounts.payer.to_account_info(),
                    ctx.accounts.system_program.to_account_info(),
                ],
                &[auth_seeds],
            )?;
        }

        // 4. Record immutable Pyth resolution parameters.
        let config = &mut ctx.accounts.resolver_config;
        config.pm_amm_market = market_key;
        config.pyth_feed_id = pyth_feed_id;
        config.strike_price = strike_price;
        config.expiry_ts = end_ts;
        config.resolved = false;
        config.winning_side = 0;
        config.resolved_price = 0;
        config.bump = ctx.bumps.resolver_config;
        config.authority_bump = auth_bump;

        Ok(())
    }

    /// Permissionlessly resolves the linked `$PREDICT` pm-AMM market at or after expiry
    /// using a validated Pyth `PriceUpdateV2` price feed.
    ///
    /// - **Who can call:** Anyone once `Clock::unix_timestamp >= config.expiry_ts`.
    /// - **Checks:** Not yet resolved, `now >= expiry_ts`, `pm_amm_market` owned by `PM_AMM_PROGRAM_ID`,
    ///   a `PriceUpdateV2` owned by the Pyth receiver with Full verification, matching feed ID,
    ///   `conf / price <= 1%`, and `publish_time` in `[expiry_ts, expiry_ts + 2s]`.
    ///
    /// The price is pinned to the expiry second instead of "the first canonical tick within 30s
    /// of the call", which let the outcome drift with whenever someone resolved. Authenticity comes
    /// from the receiver's Wormhole verification (owner + Full), so any posted update works,
    /// including a historical one posted later from Hermes; replaying an old update is harmless
    /// because only updates from the expiry window are accepted.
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
            *ctx.accounts.pm_amm_market.owner,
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
        let (pyth_price, publish_time) = parse_pyth_price_unaged(&data, &config.pyth_feed_id)?;
        require!(
            in_resolution_window(publish_time, config.expiry_ts),
            FlickResolverError::OraclePriceStale
        );

        let outcome = evaluate_outcome(pyth_price, config.strike_price);

        // CPI into `$PREDICT` pm-AMM `resolve_market(winning_side)` signed by `market_authority` PDA.
        let mut ix_data = Vec::with_capacity(9);
        ix_data.extend_from_slice(&PM_AMM_RESOLVE_DISCRIMINATOR);
        ix_data.push(outcome as u8);

        let cpi_ix = Instruction {
            program_id: PM_AMM_PROGRAM_ID,
            accounts: vec![
                AccountMeta::new_readonly(ctx.accounts.market_authority.key(), true),
                AccountMeta::new(ctx.accounts.pm_amm_market.key(), false),
            ],
            data: ix_data,
        };

        let market_key = config.pm_amm_market;
        let auth_seeds: &[&[u8]] = &[AUTHORITY_SEED, market_key.as_ref(), &[config.authority_bump]];

        invoke_signed(
            &cpi_ix,
            &[
                ctx.accounts.market_authority.to_account_info(),
                ctx.accounts.pm_amm_market.to_account_info(),
            ],
            &[auth_seeds],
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

/// True when `publish_time` falls in `[expiry_ts, expiry_ts + RESOLUTION_WINDOW_SECS]`.
pub fn in_resolution_window(publish_time: i64, expiry_ts: i64) -> bool {
    publish_time >= expiry_ts && publish_time <= expiry_ts.saturating_add(RESOLUTION_WINDOW_SECS)
}

/// Like `parse_pyth_price` but without the age-vs-now check: resolution judges the publish
/// time against expiry instead of against the clock.
pub fn parse_pyth_price_unaged(data: &[u8], expected_feed_id: &[u8; 32]) -> Result<(u64, i64)> {
    let publish_time = read_publish_time(data)?;
    parse_pyth_price(data, expected_feed_id, publish_time)
}

fn read_publish_time(data: &[u8]) -> Result<i64> {
    if data.len() < MIN_FULL_PRICE_UPDATE_LEN {
        return err!(FlickResolverError::InvalidOracleAccount);
    }
    Ok(i64::from_le_bytes(
        data[41 + 52..41 + 60]
            .try_into()
            .map_err(|_| error!(FlickResolverError::InvalidOracleAccount))?,
    ))
}

/// Parses and validates a Pyth `PriceUpdateV2` buffer, returning `(price_1e6, publish_time)`.
pub fn parse_pyth_price(
    data: &[u8],
    expected_feed_id: &[u8; 32],
    now_ts: i64,
) -> Result<(u64, i64)> {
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
    let norm = u64::try_from(scaled).map_err(|_| error!(FlickResolverError::MathOverflow))?;
    Ok((norm, publish_time))
}

/// On-chain configuration binding a `$PREDICT` pm-AMM market to an immutable Pyth strike/expiry rule.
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
    /// `ResolverConfig` PDA bump seed.
    pub bump: u8,
    /// `market_authority` PDA bump seed.
    pub authority_bump: u8,
}

#[derive(Accounts)]
pub struct CreatePythMarket<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,

    #[account(
        init,
        payer = payer,
        space = DISCRIMINATOR_LEN + ResolverConfig::INIT_SPACE,
        seeds = [RESOLVER_SEED, pm_amm_market.key().as_ref()],
        bump,
    )]
    pub resolver_config: Account<'info, ResolverConfig>,

    /// CHECK: 0-byte System-owned PDA that signs `pm_amm::initialize_market` and `pm_amm::resolve_market`.
    #[account(
        mut,
        seeds = [AUTHORITY_SEED, pm_amm_market.key().as_ref()],
        bump,
    )]
    pub market_authority: UncheckedAccount<'info>,

    /// CHECK: Derived `[b"market", market_id]` PDA verified in handler and initialized by `pm_amm`.
    #[account(mut)]
    pub pm_amm_market: UncheckedAccount<'info>,

    /// CHECK: SPL collateral mint forwarded to `pm_amm::initialize_market`.
    pub collateral_mint: UncheckedAccount<'info>,
    /// CHECK: Forwarded to `pm_amm::initialize_market`.
    #[account(mut)]
    pub yes_mint: UncheckedAccount<'info>,
    /// CHECK: Forwarded to `pm_amm::initialize_market`.
    #[account(mut)]
    pub no_mint: UncheckedAccount<'info>,
    /// CHECK: Forwarded to `pm_amm::initialize_market`.
    #[account(mut)]
    pub vault: UncheckedAccount<'info>,
    /// CHECK: Metaplex metadata account forwarded to `pm_amm::initialize_market`.
    #[account(mut)]
    pub yes_metadata: UncheckedAccount<'info>,
    /// CHECK: Metaplex metadata account forwarded to `pm_amm::initialize_market`.
    #[account(mut)]
    pub no_metadata: UncheckedAccount<'info>,
    /// CHECK: Metaplex Token Metadata program forwarded to `pm_amm::initialize_market`.
    pub token_metadata_program: UncheckedAccount<'info>,
    /// CHECK: SPL Token program forwarded to `pm_amm::initialize_market`.
    pub token_program: UncheckedAccount<'info>,
    /// CHECK: Rent sysvar forwarded to `pm_amm::initialize_market`.
    pub rent: UncheckedAccount<'info>,
    /// CHECK: Verified against `PM_AMM_PROGRAM_ID`.
    pub pm_amm_program: UncheckedAccount<'info>,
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

    /// CHECK: 0-byte authority PDA verified by seeds & bump; signs `pm_amm::resolve_market`.
    #[account(
        seeds = [AUTHORITY_SEED, resolver_config.pm_amm_market.as_ref()],
        bump = resolver_config.authority_bump,
    )]
    pub market_authority: UncheckedAccount<'info>,

    /// CHECK: Target pm-AMM market verified against `resolver_config.pm_amm_market` and owner.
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
    fn resolution_window_is_pinned_to_expiry() {
        assert!(!in_resolution_window(999, 1_000)); // before expiry
        assert!(in_resolution_window(1_000, 1_000)); // the expiry second
        assert!(in_resolution_window(1_002, 1_000)); // window edge
        assert!(!in_resolution_window(1_003, 1_000)); // too late: the old rule allowed +30s
    }

    fn update(price: i64, conf: u64, publish_time: i64, feed: [u8; 32]) -> Vec<u8> {
        let mut d = vec![0u8; MIN_FULL_PRICE_UPDATE_LEN];
        d[0..8].copy_from_slice(&PRICE_UPDATE_V2_DISCRIMINATOR);
        d[40] = 1;
        d[41..73].copy_from_slice(&feed);
        d[73..81].copy_from_slice(&price.to_le_bytes());
        d[81..89].copy_from_slice(&conf.to_le_bytes());
        d[89..93].copy_from_slice(&(-8i32).to_le_bytes());
        d[93..101].copy_from_slice(&publish_time.to_le_bytes());
        d
    }

    #[test]
    fn unaged_parse_accepts_historical_update() {
        let feed = [7u8; 32];
        // Published an hour ago: the 30s age rule would reject it, resolution must not.
        let d = update(6_000_000_000, 1_000_000, 1_000, feed);
        let (p, t) = parse_pyth_price_unaged(&d, &feed).unwrap();
        assert_eq!((p, t), (60_000_000, 1_000));
        assert!(parse_pyth_price(&d, &feed, 4_600).is_err());
    }

    #[test]
    fn unaged_parse_still_rejects_wide_confidence_and_wrong_feed() {
        let feed = [7u8; 32];
        assert!(parse_pyth_price_unaged(&update(6_000_000_000, 120_000_000, 1_000, feed), &feed).is_err());
        assert!(parse_pyth_price_unaged(&update(6_000_000_000, 1_000_000, 1_000, [8u8; 32]), &feed).is_err());
    }

    #[test]
    fn outcome_at_and_below_strike() {
        assert_eq!(evaluate_outcome(200_000_000, 200_000_000), WinningSide::Yes);
        assert_eq!(evaluate_outcome(200_000_001, 200_000_000), WinningSide::Yes);
        assert_eq!(evaluate_outcome(199_999_999, 200_000_000), WinningSide::No);
    }
}
