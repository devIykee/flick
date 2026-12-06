//! `flick_perps` — shared-pool perpetual futures engine for flick on Solana.
//!
//! Traders swipe to open 1x–10x long/short positions against a shared USDC pool.
//! Prices are validated on-chain against Pyth (`age <= 30s`, `conf / price <= 1%`).
//! Funding follows Ackerer, Hugonnier, Jermann (2026); OI caps bound pool LVR (Milionis et al.).

use anchor_lang::prelude::*;
use anchor_spl::token::{self, Mint, Token, TokenAccount, Transfer};

pub mod errors;
pub mod math;
pub mod pyth;
pub mod state;

use errors::FlickPerpsError;
use math::{
    check_oi_cap, compute_fee_ceil, compute_funding_delta, compute_maintenance_margin_ceil,
    compute_mark_price, compute_pnl_pool_favored, compute_position_funding_payment, MAX_LEVERAGE,
};
use pyth::read_pyth_price;
use state::{Market, Pool, Position, MARKET_SEED, POOL_SEED, POSITION_SEED, VAULT_SEED};

declare_id!("Dx3TxSdKjXDdBHoizKcLd68WipozJJjZmG6rzmVHe4Rn");

/// Anchor discriminator size in bytes.
const DISCRIMINATOR_LEN: usize = 8;

#[program]
pub mod flick_perps {
    use super::*;

    /// Initializes the global shared liquidity pool and its USDC collateral vault.
    ///
    /// - **Who can call:** Protocol admin (signer becomes `pool.authority`).
    /// - **Checks:** `fee_bps <= 500` (max 5%).
    pub fn initialize_pool(ctx: Context<InitializePool>, fee_bps: u16) -> Result<()> {
        require!(fee_bps <= 500, FlickPerpsError::MathOverflow);
        let pool = &mut ctx.accounts.pool;
        pool.authority = ctx.accounts.authority.key();
        pool.collateral_mint = ctx.accounts.collateral_mint.key();
        pool.vault = ctx.accounts.vault.key();
        pool.total_liquidity = 0;
        pool.fee_bps = fee_bps;
        pool.cumulative_fees = 0;
        pool.bump = ctx.bumps.pool;
        pool.vault_bump = ctx.bumps.vault;
        Ok(())
    }

    /// Deposits USDC into the shared liquidity pool vault to back trader PnL.
    ///
    /// - **Who can call:** Anyone (typically admin/LP on devnet).
    /// - **Checks:** `amount > 0`, checked addition on `pool.total_liquidity`.
    pub fn deposit_pool(ctx: Context<DepositPool>, amount: u64) -> Result<()> {
        require!(amount > 0, FlickPerpsError::ZeroCollateral);

        token::transfer(
            CpiContext::new(
                ctx.accounts.token_program.to_account_info(),
                Transfer {
                    from: ctx.accounts.depositor_token.to_account_info(),
                    to: ctx.accounts.vault.to_account_info(),
                    authority: ctx.accounts.depositor.to_account_info(),
                },
            ),
            amount,
        )?;

        let pool = &mut ctx.accounts.pool;
        pool.total_liquidity = pool
            .total_liquidity
            .checked_add(amount)
            .ok_or(FlickPerpsError::MathOverflow)?;
        Ok(())
    }

    /// Creates a new perpetual market backed by the shared pool.
    ///
    /// - **Who can call:** `pool.authority` only.
    /// - **Checks:** `max_oi_bps_of_tvl <= 10_000`, `maintenance_margin_bps < 10_000`,
    ///   `symbol.len() <= 12`.
    pub fn create_market(
        ctx: Context<CreateMarket>,
        market_id: u16,
        symbol: String,
        pyth_feed_id: [u8; 32],
        max_oi_bps_of_tvl: u16,
        maintenance_margin_bps: u16,
        liquidation_reward_bps: u16,
        kappa_bps_per_hour: u64,
        skew_scale: u64,
    ) -> Result<()> {
        require!(max_oi_bps_of_tvl <= 10_000, FlickPerpsError::MathOverflow);
        require!(
            maintenance_margin_bps > 0 && maintenance_margin_bps < 10_000,
            FlickPerpsError::MathOverflow
        );
        require!(
            liquidation_reward_bps < maintenance_margin_bps,
            FlickPerpsError::MathOverflow
        );
        require!(symbol.len() <= 12, FlickPerpsError::MathOverflow);

        let now = Clock::get()?.unix_timestamp;
        let market = &mut ctx.accounts.market;
        market.market_id = market_id;
        market.symbol = symbol;
        market.pyth_feed_id = pyth_feed_id;
        market.max_oi_bps_of_tvl = max_oi_bps_of_tvl;
        market.maintenance_margin_bps = maintenance_margin_bps;
        market.liquidation_reward_bps = liquidation_reward_bps;
        market.kappa_bps_per_hour = kappa_bps_per_hour;
        market.skew_scale = skew_scale;
        market.long_oi = 0;
        market.short_oi = 0;
        market.cumulative_funding_long = 0;
        market.last_funding_ts = now;
        market.long_count = 0;
        market.short_count = 0;
        market.paused = false;
        market.bump = ctx.bumps.market;
        Ok(())
    }

    /// Toggles emergency pause on a perpetual market (blocks new opens; closes and liquidations remain active).
    ///
    /// - **Who can call:** `pool.authority` only.
    pub fn set_market_paused(ctx: Context<SetMarketPaused>, paused: bool) -> Result<()> {
        ctx.accounts.market.paused = paused;
        Ok(())
    }

    /// Permissionless funding crank updating `market.cumulative_funding_long`
    /// using Pyth index price and OI-skewed mark price (Ackerer et al. 2026).
    ///
    /// - **Who can call:** Anyone.
    /// - **Checks:** Pyth owner, feed ID, age <= 30s, confidence <= 1%.
    pub fn accrue_funding(ctx: Context<AccrueFunding>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let market_key = ctx.accounts.market.key();
        let market = &mut ctx.accounts.market;
        let pyth = read_pyth_price(&ctx.accounts.pyth_price, &market.pyth_feed_id, now)?;
        accrue_funding_inner(market_key, market, pyth.price, now)?;
        Ok(())
    }

    /// Opens a leveraged long or short position on a perp market (one swipe).
    ///
    /// - **Who can call:** Any trader wallet.
    /// - **Checks:** Market unpaused, `collateral > 0`, `1 <= leverage <= 10`,
    ///   Pyth price fresh (<= 30s) & tight (<= 1% conf), side OI <= LVR cap (% pool TVL),
    ///   net collateral after fee > maintenance margin.
    pub fn open_position(
        ctx: Context<OpenPosition>,
        is_long: bool,
        collateral: u64,
        leverage: u8,
    ) -> Result<()> {
        require!(collateral > 0, FlickPerpsError::ZeroCollateral);
        require!(
            leverage >= 1 && leverage <= MAX_LEVERAGE,
            FlickPerpsError::InvalidLeverage
        );

        let now = Clock::get()?.unix_timestamp;
        let market_key = ctx.accounts.market.key();
        let pool = &mut ctx.accounts.pool;
        let market = &mut ctx.accounts.market;
        require!(!market.paused, FlickPerpsError::MarketPaused);

        let pyth = read_pyth_price(&ctx.accounts.pyth_price, &market.pyth_feed_id, now)?;
        accrue_funding_inner(market_key, market, pyth.price, now)?;

        let gross_notional = collateral
            .checked_mul(leverage as u64)
            .ok_or(FlickPerpsError::MathOverflow)?;

        // Fee rounds UP against trader and stays in the shared pool.
        let open_fee = compute_fee_ceil(gross_notional, pool.fee_bps)?;
        let net_collateral = collateral
            .checked_sub(open_fee)
            .ok_or(FlickPerpsError::ZeroCollateral)?;
        require!(net_collateral > 0, FlickPerpsError::ZeroCollateral);

        // Size notional from net_collateral so effective leverage is strictly == leverage (<= 10x)
        // and entry liquidation price matches the SDK/UI formula exactly.
        let size_notional = net_collateral
            .checked_mul(leverage as u64)
            .ok_or(FlickPerpsError::MathOverflow)?;

        // Enforce LVR open-interest cap per side (% of pool TVL).
        let current_side_oi = if is_long {
            market.long_oi
        } else {
            market.short_oi
        };
        check_oi_cap(
            current_side_oi,
            size_notional,
            pool.total_liquidity,
            market.max_oi_bps_of_tvl,
        )?;

        let mm = compute_maintenance_margin_ceil(size_notional, market.maintenance_margin_bps)?;
        require!(net_collateral > mm, FlickPerpsError::ZeroCollateral);

        // Execute at post-open OI-skewed mark price so trader pays their own price impact
        // (prevents self-skew round-trip profit extraction).
        let post_long_oi = if is_long {
            market
                .long_oi
                .checked_add(size_notional)
                .ok_or(FlickPerpsError::MathOverflow)?
        } else {
            market.long_oi
        };
        let post_short_oi = if is_long {
            market.short_oi
        } else {
            market
                .short_oi
                .checked_add(size_notional)
                .ok_or(FlickPerpsError::MathOverflow)?
        };
        let entry_price =
            compute_mark_price(pyth.price, post_long_oi, post_short_oi, market.skew_scale)?;

        // Pull gross collateral from trader into pool vault.
        token::transfer(
            CpiContext::new(
                ctx.accounts.token_program.to_account_info(),
                Transfer {
                    from: ctx.accounts.trader_token.to_account_info(),
                    to: ctx.accounts.vault.to_account_info(),
                    authority: ctx.accounts.trader.to_account_info(),
                },
            ),
            collateral,
        )?;

        pool.cumulative_fees = pool
            .cumulative_fees
            .checked_add(open_fee)
            .ok_or(FlickPerpsError::MathOverflow)?;
        pool.total_liquidity = pool
            .total_liquidity
            .checked_add(open_fee)
            .ok_or(FlickPerpsError::MathOverflow)?;

        if is_long {
            market.long_oi = market
                .long_oi
                .checked_add(size_notional)
                .ok_or(FlickPerpsError::MathOverflow)?;
            market.long_count = market
                .long_count
                .checked_add(1)
                .ok_or(FlickPerpsError::MathOverflow)?;
        } else {
            market.short_oi = market
                .short_oi
                .checked_add(size_notional)
                .ok_or(FlickPerpsError::MathOverflow)?;
            market.short_count = market
                .short_count
                .checked_add(1)
                .ok_or(FlickPerpsError::MathOverflow)?;
        }

        let position = &mut ctx.accounts.position;
        position.owner = ctx.accounts.trader.key();
        position.market = market.key();
        position.is_long = is_long;
        position.collateral = net_collateral;
        position.size_notional = size_notional;
        position.leverage = leverage;
        position.entry_price = entry_price;
        position.entry_funding = market.cumulative_funding_long;
        position.opened_at = now;
        position.bump = ctx.bumps.position;

        emit!(PositionOpened {
            trader: position.owner,
            market: market.key(),
            is_long,
            collateral: net_collateral,
            size_notional,
            leverage,
            entry_price,
            fee: open_fee,
            timestamp: now,
        });

        Ok(())
    }

    /// Closes the trader's open position, settles PnL & funding, and transfers net USDC payout.
    ///
    /// - **Who can call:** Position owner (`position.owner`).
    /// - **Checks:** Pyth price fresh (<= 30s) & tight (<= 1% conf), vault solvency for payout.
    pub fn close_position(ctx: Context<ClosePosition>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let market_key = ctx.accounts.market.key();
        let pool = &mut ctx.accounts.pool;
        let market = &mut ctx.accounts.market;
        let position = &ctx.accounts.position;

        let pyth = read_pyth_price(&ctx.accounts.pyth_price, &market.pyth_feed_id, now)?;
        accrue_funding_inner(market_key, market, pyth.price, now)?;

        // Execute exit at post-close OI so closing a large position never profits from its own skew.
        let post_long_oi = if position.is_long {
            market.long_oi.saturating_sub(position.size_notional)
        } else {
            market.long_oi
        };
        let post_short_oi = if position.is_long {
            market.short_oi
        } else {
            market.short_oi.saturating_sub(position.size_notional)
        };
        let exit_price =
            compute_mark_price(pyth.price, post_long_oi, post_short_oi, market.skew_scale)?;
        let pnl = compute_pnl_pool_favored(
            position.size_notional,
            position.entry_price,
            exit_price,
            position.is_long,
        )?;
        let funding_owed = compute_position_funding_payment(
            position.size_notional,
            position.is_long,
            market.cumulative_funding_long,
            position.entry_funding,
        )?;
        let close_fee = compute_fee_ceil(position.size_notional, pool.fee_bps)?;

        // equity = collateral + pnl - funding_owed - close_fee
        let equity = (position.collateral as i128)
            .checked_add(pnl)
            .ok_or(FlickPerpsError::MathOverflow)?
            .checked_sub(funding_owed)
            .ok_or(FlickPerpsError::MathOverflow)?
            .checked_sub(close_fee as i128)
            .ok_or(FlickPerpsError::MathOverflow)?;

        // Cap payout at (position.collateral + pool.total_liquidity) so winning traders can
        // always exit and never drain other traders' locked margin.
        let max_solvent_payout = position
            .collateral
            .checked_add(pool.total_liquidity)
            .ok_or(FlickPerpsError::MathOverflow)?;
        let raw_payout: u64 = if equity > 0 {
            u64::try_from(equity).map_err(|_| error!(FlickPerpsError::MathOverflow))?
        } else {
            0
        };
        let payout: u64 = raw_payout.min(max_solvent_payout);

        // Update pool TVL by net delta (pool gains when trader loses, pays up to TVL when trader wins).
        let pool_delta: i128 = (position.collateral as i128)
            .checked_sub(payout as i128)
            .ok_or(FlickPerpsError::MathOverflow)?;
        let new_tvl = (pool.total_liquidity as i128)
            .checked_add(pool_delta)
            .ok_or(FlickPerpsError::MathOverflow)?;
        pool.total_liquidity =
            u64::try_from(new_tvl.max(0)).map_err(|_| error!(FlickPerpsError::MathOverflow))?;
        pool.cumulative_fees = pool
            .cumulative_fees
            .checked_add(close_fee)
            .ok_or(FlickPerpsError::MathOverflow)?;

        // Reduce market OI.
        if position.is_long {
            market.long_oi = market.long_oi.saturating_sub(position.size_notional);
        } else {
            market.short_oi = market.short_oi.saturating_sub(position.size_notional);
        }

        if payout > 0 {
            require!(
                ctx.accounts.vault.amount >= payout,
                FlickPerpsError::InsufficientPoolLiquidity
            );
            let pool_seeds: &[&[u8]] = &[POOL_SEED, &[pool.bump]];
            token::transfer(
                CpiContext::new_with_signer(
                    ctx.accounts.token_program.to_account_info(),
                    Transfer {
                        from: ctx.accounts.vault.to_account_info(),
                        to: ctx.accounts.trader_token.to_account_info(),
                        authority: pool.to_account_info(),
                    },
                    &[pool_seeds],
                ),
                payout,
            )?;
        }

        emit!(PositionClosed {
            trader: position.owner,
            market: market.key(),
            is_long: position.is_long,
            size_notional: position.size_notional,
            entry_price: position.entry_price,
            exit_price,
            pnl,
            funding_owed,
            fee: close_fee,
            payout,
            timestamp: now,
        });

        Ok(())
    }

    /// Permissionlessly liquidates an undercollateralized position.
    ///
    /// - **Who can call:** Anyone (keeper / liquidator).
    /// - **Checks:** Pyth price fresh & tight, `equity < maintenance_margin`.
    /// - **Behavior:** Pays `min(reward, max(0, equity))` to liquidator, absorbs remaining
    ///   collateral into pool TVL, reduces OI, and closes the `Position` PDA.
    pub fn liquidate(ctx: Context<Liquidate>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let market_key = ctx.accounts.market.key();
        let pool = &mut ctx.accounts.pool;
        let market = &mut ctx.accounts.market;
        let position = &ctx.accounts.position;

        let pyth = read_pyth_price(&ctx.accounts.pyth_price, &market.pyth_feed_id, now)?;
        accrue_funding_inner(market_key, market, pyth.price, now)?;

        // Liquidate on pure Pyth index price (not OI-skewed mark) to prevent skew-hunting liquidations.
        let mark_price = pyth.price;
        let pnl = compute_pnl_pool_favored(
            position.size_notional,
            position.entry_price,
            mark_price,
            position.is_long,
        )?;
        let funding_owed = compute_position_funding_payment(
            position.size_notional,
            position.is_long,
            market.cumulative_funding_long,
            position.entry_funding,
        )?;

        let equity = (position.collateral as i128)
            .checked_add(pnl)
            .ok_or(FlickPerpsError::MathOverflow)?
            .checked_sub(funding_owed)
            .ok_or(FlickPerpsError::MathOverflow)?;
        let mm = compute_maintenance_margin_ceil(
            position.size_notional,
            market.maintenance_margin_bps,
        )?;
        require!(equity < mm as i128, FlickPerpsError::PositionHealthy);

        let target_reward =
            compute_fee_ceil(position.size_notional, market.liquidation_reward_bps)?;
        let reward = if equity > 0 {
            let eq_u64 =
                u64::try_from(equity).map_err(|_| error!(FlickPerpsError::MathOverflow))?;
            target_reward.min(eq_u64).min(position.collateral)
        } else {
            0
        };

        // Remaining collateral after liquidator reward flows into the shared pool.
        let pool_gain = position.collateral.saturating_sub(reward);
        pool.total_liquidity = pool
            .total_liquidity
            .checked_add(pool_gain)
            .ok_or(FlickPerpsError::MathOverflow)?;

        if position.is_long {
            market.long_oi = market.long_oi.saturating_sub(position.size_notional);
        } else {
            market.short_oi = market.short_oi.saturating_sub(position.size_notional);
        }

        if reward > 0 {
            let pool_seeds: &[&[u8]] = &[POOL_SEED, &[pool.bump]];
            token::transfer(
                CpiContext::new_with_signer(
                    ctx.accounts.token_program.to_account_info(),
                    Transfer {
                        from: ctx.accounts.vault.to_account_info(),
                        to: ctx.accounts.liquidator_token.to_account_info(),
                        authority: pool.to_account_info(),
                    },
                    &[pool_seeds],
                ),
                reward,
            )?;
        }

        emit!(PositionLiquidated {
            trader: position.owner,
            liquidator: ctx.accounts.liquidator.key(),
            market: market.key(),
            mark_price,
            equity,
            reward,
            timestamp: now,
        });

        Ok(())
    }
}

/// Internal helper shared across instructions to accrue Ackerer et al. funding.
fn accrue_funding_inner(
    market_key: Pubkey,
    market: &mut Market,
    index_price: u64,
    now: i64,
) -> Result<()> {
    let dt = now.saturating_sub(market.last_funding_ts);
    if dt <= 0 {
        return Ok(());
    }
    let mark_price =
        compute_mark_price(index_price, market.long_oi, market.short_oi, market.skew_scale)?;
    let delta = compute_funding_delta(index_price, mark_price, market.kappa_bps_per_hour, dt)?;
    market.cumulative_funding_long = market
        .cumulative_funding_long
        .checked_add(delta)
        .ok_or(FlickPerpsError::MathOverflow)?;
    market.last_funding_ts = now;

    emit!(FundingAccrued {
        market: market_key,
        index_price,
        mark_price,
        funding_delta: delta,
        cumulative_funding_long: market.cumulative_funding_long,
        timestamp: now,
    });
    Ok(())
}

// ============================================================================
// Account Contexts
// ============================================================================

#[derive(Accounts)]
pub struct InitializePool<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,

    pub collateral_mint: Account<'info, Mint>,

    #[account(
        init,
        payer = authority,
        space = DISCRIMINATOR_LEN + Pool::INIT_SPACE,
        seeds = [POOL_SEED],
        bump,
    )]
    pub pool: Account<'info, Pool>,

    #[account(
        init,
        payer = authority,
        token::mint = collateral_mint,
        token::authority = pool,
        seeds = [VAULT_SEED],
        bump,
    )]
    pub vault: Account<'info, TokenAccount>,

    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct DepositPool<'info> {
    #[account(mut)]
    pub depositor: Signer<'info>,

    #[account(
        mut,
        seeds = [POOL_SEED],
        bump = pool.bump,
    )]
    pub pool: Account<'info, Pool>,

    #[account(
        mut,
        constraint = vault.key() == pool.vault @ FlickPerpsError::Unauthorized,
    )]
    pub vault: Account<'info, TokenAccount>,

    #[account(
        mut,
        constraint = depositor_token.mint == pool.collateral_mint @ FlickPerpsError::Unauthorized,
    )]
    pub depositor_token: Account<'info, TokenAccount>,

    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
#[instruction(market_id: u16)]
pub struct CreateMarket<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,

    #[account(
        seeds = [POOL_SEED],
        bump = pool.bump,
        constraint = pool.authority == authority.key() @ FlickPerpsError::Unauthorized,
    )]
    pub pool: Account<'info, Pool>,

    #[account(
        init,
        payer = authority,
        space = DISCRIMINATOR_LEN + Market::INIT_SPACE,
        seeds = [MARKET_SEED, &market_id.to_le_bytes()],
        bump,
    )]
    pub market: Account<'info, Market>,

    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct SetMarketPaused<'info> {
    pub authority: Signer<'info>,

    #[account(
        seeds = [POOL_SEED],
        bump = pool.bump,
        constraint = pool.authority == authority.key() @ FlickPerpsError::Unauthorized,
    )]
    pub pool: Account<'info, Pool>,

    #[account(
        mut,
        seeds = [MARKET_SEED, &market.market_id.to_le_bytes()],
        bump = market.bump,
    )]
    pub market: Account<'info, Market>,
}

#[derive(Accounts)]
pub struct AccrueFunding<'info> {
    #[account(
        mut,
        seeds = [MARKET_SEED, &market.market_id.to_le_bytes()],
        bump = market.bump,
    )]
    pub market: Account<'info, Market>,

    /// CHECK: Verified in `read_pyth_price` against `PYTH_RECEIVER_PROGRAM_ID`,
    /// `PriceUpdateV2` discriminator, `VerificationLevel::Full`, and `market.pyth_feed_id`.
    pub pyth_price: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct OpenPosition<'info> {
    #[account(mut)]
    pub trader: Signer<'info>,

    #[account(
        mut,
        seeds = [POOL_SEED],
        bump = pool.bump,
    )]
    pub pool: Account<'info, Pool>,

    #[account(
        mut,
        seeds = [MARKET_SEED, &market.market_id.to_le_bytes()],
        bump = market.bump,
    )]
    pub market: Account<'info, Market>,

    #[account(
        init,
        payer = trader,
        space = DISCRIMINATOR_LEN + Position::INIT_SPACE,
        seeds = [POSITION_SEED, market.key().as_ref(), trader.key().as_ref()],
        bump,
    )]
    pub position: Account<'info, Position>,

    #[account(
        mut,
        constraint = vault.key() == pool.vault @ FlickPerpsError::Unauthorized,
    )]
    pub vault: Account<'info, TokenAccount>,

    #[account(
        mut,
        constraint = trader_token.key() != vault.key() @ FlickPerpsError::Unauthorized,
        constraint = trader_token.mint == pool.collateral_mint @ FlickPerpsError::Unauthorized,
        constraint = trader_token.owner == trader.key() @ FlickPerpsError::Unauthorized,
    )]
    pub trader_token: Account<'info, TokenAccount>,

    /// CHECK: Validated by `read_pyth_price`.
    pub pyth_price: UncheckedAccount<'info>,

    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct ClosePosition<'info> {
    #[account(mut)]
    pub trader: Signer<'info>,

    #[account(
        mut,
        seeds = [POOL_SEED],
        bump = pool.bump,
    )]
    pub pool: Account<'info, Pool>,

    #[account(
        mut,
        seeds = [MARKET_SEED, &market.market_id.to_le_bytes()],
        bump = market.bump,
    )]
    pub market: Account<'info, Market>,

    #[account(
        mut,
        close = trader,
        seeds = [POSITION_SEED, market.key().as_ref(), trader.key().as_ref()],
        bump = position.bump,
        constraint = position.owner == trader.key() @ FlickPerpsError::Unauthorized,
        constraint = position.market == market.key() @ FlickPerpsError::Unauthorized,
    )]
    pub position: Account<'info, Position>,

    #[account(
        mut,
        constraint = vault.key() == pool.vault @ FlickPerpsError::Unauthorized,
    )]
    pub vault: Account<'info, TokenAccount>,

    #[account(
        mut,
        constraint = trader_token.key() != vault.key() @ FlickPerpsError::Unauthorized,
        constraint = trader_token.mint == pool.collateral_mint @ FlickPerpsError::Unauthorized,
        constraint = trader_token.owner == trader.key() @ FlickPerpsError::Unauthorized,
    )]
    pub trader_token: Account<'info, TokenAccount>,

    /// CHECK: Validated by `read_pyth_price`.
    pub pyth_price: UncheckedAccount<'info>,

    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct Liquidate<'info> {
    #[account(mut)]
    pub liquidator: Signer<'info>,

    #[account(
        mut,
        seeds = [POOL_SEED],
        bump = pool.bump,
    )]
    pub pool: Account<'info, Pool>,

    #[account(
        mut,
        seeds = [MARKET_SEED, &market.market_id.to_le_bytes()],
        bump = market.bump,
    )]
    pub market: Account<'info, Market>,

    #[account(
        mut,
        close = liquidator,
        seeds = [POSITION_SEED, market.key().as_ref(), position.owner.as_ref()],
        bump = position.bump,
        constraint = position.market == market.key() @ FlickPerpsError::Unauthorized,
    )]
    pub position: Account<'info, Position>,

    #[account(
        mut,
        constraint = vault.key() == pool.vault @ FlickPerpsError::Unauthorized,
    )]
    pub vault: Account<'info, TokenAccount>,

    #[account(
        mut,
        constraint = liquidator_token.key() != vault.key() @ FlickPerpsError::Unauthorized,
        constraint = liquidator_token.mint == pool.collateral_mint @ FlickPerpsError::Unauthorized,
    )]
    pub liquidator_token: Account<'info, TokenAccount>,

    /// CHECK: Validated by `read_pyth_price`.
    pub pyth_price: UncheckedAccount<'info>,

    pub token_program: Program<'info, Token>,
}

// ============================================================================
// Events
// ============================================================================

#[event]
pub struct PositionOpened {
    pub trader: Pubkey,
    pub market: Pubkey,
    pub is_long: bool,
    pub collateral: u64,
    pub size_notional: u64,
    pub leverage: u8,
    pub entry_price: u64,
    pub fee: u64,
    pub timestamp: i64,
}

#[event]
pub struct PositionClosed {
    pub trader: Pubkey,
    pub market: Pubkey,
    pub is_long: bool,
    pub size_notional: u64,
    pub entry_price: u64,
    pub exit_price: u64,
    pub pnl: i128,
    pub funding_owed: i128,
    pub fee: u64,
    pub payout: u64,
    pub timestamp: i64,
}

#[event]
pub struct PositionLiquidated {
    pub trader: Pubkey,
    pub liquidator: Pubkey,
    pub market: Pubkey,
    pub mark_price: u64,
    pub equity: i128,
    pub reward: u64,
    pub timestamp: i64,
}

#[event]
pub struct FundingAccrued {
    pub market: Pubkey,
    pub index_price: u64,
    pub mark_price: u64,
    pub funding_delta: i128,
    pub cumulative_funding_long: i128,
    pub timestamp: i64,
}
