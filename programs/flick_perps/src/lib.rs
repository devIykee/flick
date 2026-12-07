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
    blend_entry_funding, blend_entry_price, check_oi_cap, compute_execution_price_with_conf,
    compute_fee_ceil, compute_funding_delta, compute_maintenance_margin_ceil, compute_mark_price,
    compute_pnl_pool_favored, compute_position_funding_payment, insurance_share,
    update_ewma_variance, vol_scaled_cap_bps, BPS_DENOMINATOR, DEFAULT_MIN_CAP_SCALE_BPS,
    DEFAULT_TARGET_VAR_PER_SEC_1E18, DEFAULT_VOL_HALF_LIFE_SECS, MAX_LEVERAGE, MIN_COLLATERAL,
    TRIGGER_KEEPER_REWARD,
};
use pyth::{read_pyth_price, ValidatedPrice};
use state::{
    Insurance, Market, MarketRisk, Pool, Position, TriggerOrder, INSURANCE_SEED, MARKET_SEED,
    POOL_SEED, POSITION_SEED, RISK_SEED, TRIGGER_SEED, VAULT_SEED,
};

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

    /// Creates the insurance fund account. Permissionless and idempotent in effect: it can only
    /// be created once, at its fixed PDA, with a zero balance.
    pub fn init_insurance(ctx: Context<InitInsurance>) -> Result<()> {
        let insurance = &mut ctx.accounts.insurance;
        insurance.balance = 0;
        insurance.total_covered = 0;
        insurance.bump = ctx.bumps.insurance;
        Ok(())
    }

    /// Creates a market's volatility state with default parameters. Permissionless: the data is
    /// deterministic, and only the pool authority can change the parameters afterwards.
    pub fn init_market_risk(ctx: Context<InitMarketRisk>) -> Result<()> {
        let risk = &mut ctx.accounts.market_risk;
        risk.market = ctx.accounts.market.key();
        risk.var_per_sec_1e18 = 0;
        risk.last_price = 0;
        risk.last_ts = 0;
        risk.samples = 0;
        risk.target_var_per_sec_1e18 = DEFAULT_TARGET_VAR_PER_SEC_1E18;
        risk.half_life_secs = DEFAULT_VOL_HALF_LIFE_SECS;
        risk.min_cap_scale_bps = DEFAULT_MIN_CAP_SCALE_BPS;
        risk.bump = ctx.bumps.market_risk;
        Ok(())
    }

    /// Tunes a market's volatility scaling.
    ///
    /// - **Who can call:** `pool.authority`.
    /// - **Checks:** `target_var > 0`, `half_life >= 60s`, `min_scale_bps` in `1..=10_000`.
    pub fn set_risk_params(
        ctx: Context<SetRiskParams>,
        target_var_per_sec_1e18: u128,
        half_life_secs: u32,
        min_cap_scale_bps: u16,
    ) -> Result<()> {
        require!(
            target_var_per_sec_1e18 > 0
                && half_life_secs >= 60
                && min_cap_scale_bps >= 1
                && (min_cap_scale_bps as u128) <= BPS_DENOMINATOR,
            FlickPerpsError::InvalidRiskParams
        );
        let risk = &mut ctx.accounts.market_risk;
        risk.target_var_per_sec_1e18 = target_var_per_sec_1e18;
        risk.half_life_secs = half_life_secs;
        risk.min_cap_scale_bps = min_cap_scale_bps;
        Ok(())
    }

    /// One swipe on a perp market.
    ///
    /// - No position: opens one.
    /// - Same side: adds to it at a notional-weighted entry price and funding snapshot, the
    ///   way netting perp venues aggregate a trader's exposure per market.
    /// - Opposite side: settles the existing position in full (PnL, funding, fee, payout),
    ///   then opens the new side. One swipe always leaves the trader holding their latest call.
    ///
    /// - **Who can call:** Any trader wallet.
    /// - **Checks:** Market unpaused, `collateral >= MIN_COLLATERAL`, `1 <= leverage <= 10`,
    ///   Pyth fresh (<= 30s) & tight (<= 1% conf), side OI within the volatility-scaled LVR cap,
    ///   combined collateral above maintenance margin.
    pub fn open_position(
        ctx: Context<OpenPosition>,
        is_long: bool,
        collateral: u64,
        leverage: u8,
    ) -> Result<()> {
        require!(collateral >= MIN_COLLATERAL, FlickPerpsError::ZeroCollateral);
        require!(
            leverage >= 1 && leverage <= MAX_LEVERAGE,
            FlickPerpsError::InvalidLeverage
        );

        let now = Clock::get()?.unix_timestamp;
        let market_key = ctx.accounts.market.key();
        let trader_key = ctx.accounts.trader.key();
        let pool = &mut ctx.accounts.pool;
        let market = &mut ctx.accounts.market;
        let insurance = &mut ctx.accounts.insurance;
        let risk = &mut ctx.accounts.market_risk;
        let position = &mut ctx.accounts.position;
        require!(!market.paused, FlickPerpsError::MarketPaused);

        let pyth = read_pyth_price(&ctx.accounts.pyth_price, &market.pyth_feed_id, now)?;
        accrue_funding_inner(market_key, market, pyth.price, now)?;
        update_risk(risk, pyth.price, now);

        let mut existing = position.size_notional > 0;
        let mut flipped_from_opened_at: Option<i64> = None;
        if existing {
            // A recycled PDA always belongs to this trader and market (seeds), but be explicit.
            require!(
                position.owner == trader_key && position.market == market_key,
                FlickPerpsError::Unauthorized
            );
        }

        // Opposite side: settle the old position in full first.
        if existing && position.is_long != is_long {
            flipped_from_opened_at = Some(position.opened_at);
            let full_notional = position.size_notional;
            let full_collateral = position.collateral;
            let s = settle_portion(
                pool,
                market,
                insurance,
                position,
                full_notional,
                full_collateral,
                &pyth,
            )?;
            if s.payout > 0 {
                pay_from_vault(
                    &ctx.accounts.vault,
                    &ctx.accounts.trader_token.to_account_info(),
                    pool,
                    &ctx.accounts.token_program,
                    s.payout,
                )?;
            }
            emit!(PositionClosed {
                trader: trader_key,
                market: market_key,
                is_long: position.is_long,
                size_notional: full_notional,
                entry_price: position.entry_price,
                exit_price: s.exit_price,
                pnl: s.pnl,
                funding_owed: s.funding,
                fee: s.fee,
                payout: s.payout,
                timestamp: now,
            });
            position.size_notional = 0;
            position.collateral = 0;
            existing = false;
        }

        let gross_notional = collateral
            .checked_mul(leverage as u64)
            .ok_or(FlickPerpsError::MathOverflow)?;

        // Fee rounds UP against trader; 20% funds insurance, the rest stays with LPs.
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

        // LVR open-interest cap per side (% of pool TVL), scaled down as volatility rises.
        let current_side_oi = if is_long {
            market.long_oi
        } else {
            market.short_oi
        };
        let cap_bps = vol_scaled_cap_bps(
            market.max_oi_bps_of_tvl,
            risk.var_per_sec_1e18,
            risk.target_var_per_sec_1e18,
            risk.min_cap_scale_bps,
            risk.samples,
        );
        check_oi_cap(current_side_oi, size_notional, pool.total_liquidity, cap_bps)?;

        let total_collateral = if existing {
            position
                .collateral
                .checked_add(net_collateral)
                .ok_or(FlickPerpsError::MathOverflow)?
        } else {
            net_collateral
        };
        let total_notional = if existing {
            position
                .size_notional
                .checked_add(size_notional)
                .ok_or(FlickPerpsError::MathOverflow)?
        } else {
            size_notional
        };
        let mm = compute_maintenance_margin_ceil(total_notional, market.maintenance_margin_bps)?;
        require!(total_collateral > mm, FlickPerpsError::ZeroCollateral);

        // Execute on Pyth index with adverse confidence-band spread (longs buy at price + conf,
        // shorts sell at price - conf). Eliminates sandwich front-running and confidence LVR
        // while OI-skewed mark price continues driving Ackerer et al. funding.
        let fill_price = compute_execution_price_with_conf(pyth.price, pyth.conf, is_long)?;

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

        book_fee(pool, insurance, open_fee)?;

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

        if existing {
            position.entry_price = blend_entry_price(
                position.size_notional,
                position.entry_price,
                size_notional,
                fill_price,
                is_long,
            )?;
            position.entry_funding = blend_entry_funding(
                position.size_notional,
                position.entry_funding,
                size_notional,
                market.cumulative_funding_long,
                is_long,
            )?;
            position.collateral = total_collateral;
            position.size_notional = total_notional;
            // Effective leverage of the combined position, rounded up and kept in 1..=10.
            let lev = (total_notional as u128 + total_collateral as u128 - 1) / total_collateral as u128;
            position.leverage = (lev as u8).clamp(1, MAX_LEVERAGE);

            // Prevent adding OI to an already-underwater/liquidatable position.
            let combined_pnl = compute_pnl_pool_favored(
                position.size_notional,
                position.entry_price,
                pyth.price,
                position.is_long,
            )?;
            let combined_funding = compute_position_funding_payment(
                position.size_notional,
                position.is_long,
                market.cumulative_funding_long,
                position.entry_funding,
            )?;
            let combined_equity = (position.collateral as i128)
                .checked_add(combined_pnl)
                .and_then(|v| v.checked_sub(combined_funding))
                .ok_or(FlickPerpsError::MathOverflow)?;
            require!(
                combined_equity > mm as i128,
                FlickPerpsError::PositionWouldBeUnhealthy
            );
        } else {
            position.owner = trader_key;
            position.market = market_key;
            position.is_long = is_long;
            position.collateral = net_collateral;
            position.size_notional = size_notional;
            position.leverage = leverage;
            position.entry_price = fill_price;
            position.entry_funding = market.cumulative_funding_long;
            // Strictly advance opened_at on same-second flip so any prior opposite-side TriggerOrder is void.
            position.opened_at = match flipped_from_opened_at {
                Some(prev) => now.max(prev.saturating_add(1)),
                None => now,
            };
            position.bump = ctx.bumps.position;
        }

        emit!(PositionOpened {
            trader: trader_key,
            market: market_key,
            is_long,
            collateral: net_collateral,
            size_notional,
            leverage,
            entry_price: fill_price,
            fee: open_fee,
            timestamp: now,
        });

        Ok(())
    }

    /// Closes the trader's open position, settles PnL & funding, and transfers net USDC payout.
    ///
    /// - **Who can call:** Position owner (`position.owner`).
    /// - **Checks:** Pyth price fresh (<= 30s) & tight (<= 1% conf), vault solvency for payout.
    /// - **Remaining accounts (optional):** `[trigger_order]`, the position's `TriggerOrder` PDA,
    ///   writable. When it exists it is closed with the position (rent to the trader), so a
    ///   reopen in the same second can never inherit it.
    pub fn close_position<'info>(ctx: Context<'_, '_, 'info, 'info, ClosePosition<'info>>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let market_key = ctx.accounts.market.key();
        let pool = &mut ctx.accounts.pool;
        let market = &mut ctx.accounts.market;
        let insurance = &mut ctx.accounts.insurance;
        let position = &ctx.accounts.position;

        let pyth = read_pyth_price(&ctx.accounts.pyth_price, &market.pyth_feed_id, now)?;
        accrue_funding_inner(market_key, market, pyth.price, now)?;
        update_risk(&mut ctx.accounts.market_risk, pyth.price, now);

        let s = settle_portion(
            pool,
            market,
            insurance,
            position,
            position.size_notional,
            position.collateral,
            &pyth,
        )?;
        if s.payout > 0 {
            pay_from_vault(
                &ctx.accounts.vault,
                &ctx.accounts.trader_token.to_account_info(),
                pool,
                &ctx.accounts.token_program,
                s.payout,
            )?;
        }

        close_trailing_trigger(
            ctx.remaining_accounts.first(),
            &position.key(),
            &ctx.accounts.trader.to_account_info(),
        )?;

        emit!(PositionClosed {
            trader: position.owner,
            market: market_key,
            is_long: position.is_long,
            size_notional: position.size_notional,
            entry_price: position.entry_price,
            exit_price: s.exit_price,
            pnl: s.pnl,
            funding_owed: s.funding,
            fee: s.fee,
            payout: s.payout,
            timestamp: now,
        });

        Ok(())
    }

    /// Partially closes a position: settles `close_bps / 10_000` of its notional and collateral
    /// at the current price and leaves the rest open at the same entry.
    ///
    /// - **Who can call:** Position owner.
    /// - **Checks:** `1 <= close_bps < 10_000`, Pyth fresh & tight, the remainder stays above
    ///   maintenance margin at the current price.
    pub fn decrease_position(ctx: Context<DecreasePosition>, close_bps: u16) -> Result<()> {
        require!(
            close_bps >= 1 && (close_bps as u128) < BPS_DENOMINATOR,
            FlickPerpsError::InvalidCloseBps
        );
        let now = Clock::get()?.unix_timestamp;
        let market_key = ctx.accounts.market.key();
        let pool = &mut ctx.accounts.pool;
        let market = &mut ctx.accounts.market;
        let insurance = &mut ctx.accounts.insurance;
        let position = &mut ctx.accounts.position;

        let pyth = read_pyth_price(&ctx.accounts.pyth_price, &market.pyth_feed_id, now)?;
        accrue_funding_inner(market_key, market, pyth.price, now)?;
        update_risk(&mut ctx.accounts.market_risk, pyth.price, now);

        let close_notional =
            ((position.size_notional as u128) * close_bps as u128 / BPS_DENOMINATOR) as u64;
        let close_collateral =
            ((position.collateral as u128) * close_bps as u128 / BPS_DENOMINATOR) as u64;
        require!(close_notional > 0, FlickPerpsError::InvalidCloseBps);

        let s = settle_portion(
            pool,
            market,
            insurance,
            position,
            close_notional,
            close_collateral,
            &pyth,
        )?;

        position.size_notional = position.size_notional - close_notional;
        position.collateral = position.collateral - close_collateral;
        require!(
            position.collateral >= MIN_COLLATERAL,
            FlickPerpsError::ZeroCollateral
        );

        // The remainder must still be healthy at the index price.
        let rem_pnl = compute_pnl_pool_favored(
            position.size_notional,
            position.entry_price,
            pyth.price,
            position.is_long,
        )?;
        let rem_funding = compute_position_funding_payment(
            position.size_notional,
            position.is_long,
            market.cumulative_funding_long,
            position.entry_funding,
        )?;
        let rem_equity = (position.collateral as i128) + rem_pnl - rem_funding;
        let rem_mm =
            compute_maintenance_margin_ceil(position.size_notional, market.maintenance_margin_bps)?;
        require!(
            rem_equity > rem_mm as i128,
            FlickPerpsError::PositionWouldBeUnhealthy
        );

        if s.payout > 0 {
            pay_from_vault(
                &ctx.accounts.vault,
                &ctx.accounts.trader_token.to_account_info(),
                pool,
                &ctx.accounts.token_program,
                s.payout,
            )?;
        }

        emit!(PositionDecreased {
            trader: position.owner,
            market: market_key,
            close_bps,
            closed_notional: close_notional,
            exit_price: s.exit_price,
            pnl: s.pnl,
            funding_owed: s.funding,
            fee: s.fee,
            payout: s.payout,
            remaining_notional: position.size_notional,
            timestamp: now,
        });
        Ok(())
    }

    /// Sets (or replaces) take-profit and stop-loss prices on the caller's position.
    ///
    /// - **Who can call:** Position owner.
    /// - **Checks:** at least one price set; with both set, take-profit is on the profitable side
    ///   of stop-loss (above it for longs, below it for shorts).
    pub fn set_triggers(
        ctx: Context<SetTriggers>,
        take_profit_price: u64,
        stop_loss_price: u64,
    ) -> Result<()> {
        let position = &ctx.accounts.position;
        require!(
            take_profit_price > 0 || stop_loss_price > 0,
            FlickPerpsError::InvalidTriggerPrices
        );
        if take_profit_price > 0 && stop_loss_price > 0 {
            require!(
                if position.is_long {
                    take_profit_price > stop_loss_price
                } else {
                    take_profit_price < stop_loss_price
                },
                FlickPerpsError::InvalidTriggerPrices
            );
        }
        let order = &mut ctx.accounts.trigger_order;
        order.owner = position.owner;
        order.position = position.key();
        order.market = position.market;
        order.position_opened_at = position.opened_at;
        order.take_profit_price = take_profit_price;
        order.stop_loss_price = stop_loss_price;
        order.bump = ctx.bumps.trigger_order;
        emit!(TriggersSet {
            position: order.position,
            take_profit_price,
            stop_loss_price,
        });
        Ok(())
    }

    /// Removes the caller's take-profit / stop-loss order and refunds its rent.
    pub fn cancel_triggers(_ctx: Context<CancelTriggers>) -> Result<()> {
        Ok(())
    }

    /// Closes a position whose take-profit or stop-loss has been reached. Anyone may call; the
    /// caller earns `TRIGGER_KEEPER_REWARD` (0.10 USDC, capped by the payout) and the owner gets
    /// the rest plus both rents.
    ///
    /// Executes at the live index with the usual confidence-band spread, so a stop can fill past
    /// its price when the market gaps (Kaminski & Lo 2014: a stop limits exposure, not the
    /// fill). The keeper reward is paid out of the owner's payout, never from LPs.
    ///
    /// - **Checks:** order matches this position and the same opening (`position_opened_at`),
    ///   Pyth fresh & tight, long: `price >= tp` or `price <= sl`; short: `price <= tp` or
    ///   `price >= sl`.
    pub fn execute_trigger(ctx: Context<ExecuteTrigger>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let market_key = ctx.accounts.market.key();
        let pool = &mut ctx.accounts.pool;
        let market = &mut ctx.accounts.market;
        let insurance = &mut ctx.accounts.insurance;
        let position = &ctx.accounts.position;
        let order = &ctx.accounts.trigger_order;

        require!(
            order.position_opened_at == position.opened_at,
            FlickPerpsError::StaleTrigger
        );

        let pyth = read_pyth_price(&ctx.accounts.pyth_price, &market.pyth_feed_id, now)?;
        let p = pyth.price;
        let (tp, sl) = (order.take_profit_price, order.stop_loss_price);
        let hit = if position.is_long {
            (tp > 0 && p >= tp) || (sl > 0 && p <= sl)
        } else {
            (tp > 0 && p <= tp) || (sl > 0 && p >= sl)
        };
        require!(hit, FlickPerpsError::TriggerNotReached);

        accrue_funding_inner(market_key, market, p, now)?;
        update_risk(&mut ctx.accounts.market_risk, p, now);

        let s = settle_portion(
            pool,
            market,
            insurance,
            position,
            position.size_notional,
            position.collateral,
            &pyth,
        )?;
        let reward = TRIGGER_KEEPER_REWARD.min(s.payout);
        let to_owner = s.payout - reward;
        if reward > 0 {
            pay_from_vault(
                &ctx.accounts.vault,
                &ctx.accounts.keeper_token.to_account_info(),
                pool,
                &ctx.accounts.token_program,
                reward,
            )?;
        }
        if to_owner > 0 {
            pay_from_vault(
                &ctx.accounts.vault,
                &ctx.accounts.owner_token.to_account_info(),
                pool,
                &ctx.accounts.token_program,
                to_owner,
            )?;
        }

        emit!(TriggerExecuted {
            position: position.key(),
            keeper: ctx.accounts.keeper.key(),
            index_price: p,
            exit_price: s.exit_price,
            pnl: s.pnl,
            payout: to_owner,
            keeper_reward: reward,
            timestamp: now,
        });
        Ok(())
    }

    /// Permissionlessly liquidates an undercollateralized position.
    ///
    /// - **Who can call:** Anyone (keeper / liquidator).
    /// - **Checks:** Pyth price fresh & tight, `equity < maintenance_margin`.
    /// - **Behavior:** Pays `min(reward, max(0, equity))` to liquidator, absorbs remaining
    ///   collateral into pool TVL, covers any negative equity from the insurance fund, reduces
    ///   OI, and closes the `Position` PDA.
    /// - **Remaining accounts (optional):** `[trigger_order, owner]`, the position's
    ///   `TriggerOrder` PDA and the position owner, both writable. When the order exists it is
    ///   closed with the position and its rent returned to the owner.
    pub fn liquidate<'info>(ctx: Context<'_, '_, 'info, 'info, Liquidate<'info>>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let market_key = ctx.accounts.market.key();
        let pool = &mut ctx.accounts.pool;
        let market = &mut ctx.accounts.market;
        let insurance = &mut ctx.accounts.insurance;
        let position = &ctx.accounts.position;

        let pyth = read_pyth_price(&ctx.accounts.pyth_price, &market.pyth_feed_id, now)?;
        accrue_funding_inner(market_key, market, pyth.price, now)?;
        update_risk(&mut ctx.accounts.market_risk, pyth.price, now);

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

        // Gap past zero equity: the pool collected less than mark-to-market. Insurance makes LPs
        // whole for that shortfall, up to its balance.
        if equity < 0 {
            let shortfall = u64::try_from(-equity).unwrap_or(u64::MAX);
            cover_shortfall_to_pool(pool, insurance, shortfall, position.key(), now)?;
        }

        if position.is_long {
            market.long_oi = market.long_oi.saturating_sub(position.size_notional);
        } else {
            market.short_oi = market.short_oi.saturating_sub(position.size_notional);
        }

        if reward > 0 {
            pay_from_vault(
                &ctx.accounts.vault,
                &ctx.accounts.liquidator_token.to_account_info(),
                pool,
                &ctx.accounts.token_program,
                reward,
            )?;
        }

        if let Some(order) = ctx.remaining_accounts.first() {
            let owner = ctx
                .remaining_accounts
                .get(1)
                .ok_or(FlickPerpsError::Unauthorized)?;
            require_keys_eq!(owner.key(), position.owner, FlickPerpsError::Unauthorized);
            close_trailing_trigger(Some(order), &position.key(), owner)?;
        }

        emit!(PositionLiquidated {
            trader: position.owner,
            liquidator: ctx.accounts.liquidator.key(),
            market: market_key,
            mark_price,
            equity,
            reward,
            timestamp: now,
        });

        Ok(())
    }
}

/// Result of settling part or all of a position.
struct Settlement {
    exit_price: u64,
    pnl: i128,
    funding: i128,
    fee: u64,
    /// Amount owed to the trader (from LP liquidity plus any insurance top-up).
    payout: u64,
}

/// Settles `close_notional` / `close_collateral` of `position` at the current price: PnL,
/// funding, close fee, pool and insurance accounting, and OI. Does not move tokens or mutate the
/// position; callers pay `payout` and shrink or close the position.
///
/// Shortfalls: negative equity is covered to LPs from insurance; a payout above
/// `collateral + LP liquidity` is topped up from insurance before being capped.

/// Closes `position`'s `TriggerOrder` when the caller passed it, sending its rent to `rent_to`.
///
/// The order PDA is keyed by the position PDA, which a reopen reuses. `position_opened_at` voids
/// an order across reopens, but only at one-second resolution: a close and reopen inside the
/// same second would otherwise inherit the old TP/SL. Closing the order with the position removes
/// that case. A missing (never set, or already executed or cancelled) order is a no-op.
fn close_trailing_trigger<'info>(
    order: Option<&'info AccountInfo<'info>>,
    position: &Pubkey,
    rent_to: &AccountInfo<'info>,
) -> Result<()> {
    let Some(order) = order else { return Ok(()) };
    let (pda, _) = Pubkey::find_program_address(&[TRIGGER_SEED, position.as_ref()], &crate::ID);
    require_keys_eq!(order.key(), pda, FlickPerpsError::Unauthorized);
    if order.owner != &crate::ID || order.data_is_empty() {
        return Ok(());
    }
    let account: Account<'info, TriggerOrder> = Account::try_from(order)?;
    account.close(rent_to.clone())
}

fn settle_portion(
    pool: &mut Pool,
    market: &mut Market,
    insurance: &mut Insurance,
    position: &Position,
    close_notional: u64,
    close_collateral: u64,
    pyth: &ValidatedPrice,
) -> Result<Settlement> {
    let now = pyth.publish_time;
    // Exit on Pyth index with adverse confidence-band spread (closing long sells at price - conf,
    // closing short buys at price + conf). Zero sandwiching or self-skew arbitrage.
    let exit_price = compute_execution_price_with_conf(pyth.price, pyth.conf, !position.is_long)?;
    let pnl = compute_pnl_pool_favored(
        close_notional,
        position.entry_price,
        exit_price,
        position.is_long,
    )?;
    let funding = compute_position_funding_payment(
        close_notional,
        position.is_long,
        market.cumulative_funding_long,
        position.entry_funding,
    )?;
    let fee = compute_fee_ceil(close_notional, pool.fee_bps)?;

    // equity = collateral + pnl - funding - fee
    let equity = (close_collateral as i128)
        .checked_add(pnl)
        .and_then(|v| v.checked_sub(funding))
        .and_then(|v| v.checked_sub(fee as i128))
        .ok_or(FlickPerpsError::MathOverflow)?;

    let raw_payout: u64 = if equity > 0 {
        u64::try_from(equity).map_err(|_| error!(FlickPerpsError::MathOverflow))?
    } else {
        0
    };

    // LPs can pay at most this portion's collateral plus their liquidity; insurance tops up the
    // rest before the payout is capped, so winners are paid in full while insurance lasts.
    let lp_cap = close_collateral
        .checked_add(pool.total_liquidity)
        .ok_or(FlickPerpsError::MathOverflow)?;
    let from_lp = raw_payout.min(lp_cap);
    let from_insurance = (raw_payout - from_lp).min(insurance.balance);
    let payout = from_lp + from_insurance;
    if from_insurance > 0 {
        insurance.balance -= from_insurance;
        insurance.total_covered = insurance.total_covered.saturating_add(from_insurance);
        emit!(InsuranceCovered {
            kind: 1,
            amount: from_insurance,
            remaining_balance: insurance.balance,
            timestamp: now,
        });
    }

    // Pool TVL moves by the collateral it keeps minus what it pays out.
    let pool_delta = (close_collateral as i128) - (from_lp as i128);
    let new_tvl = (pool.total_liquidity as i128)
        .checked_add(pool_delta)
        .ok_or(FlickPerpsError::MathOverflow)?;
    pool.total_liquidity =
        u64::try_from(new_tvl.max(0)).map_err(|_| error!(FlickPerpsError::MathOverflow))?;

    // The close fee was taken out of equity above, so it already sits in the pool's share.
    // Move the insurance cut of the fee the trader actually paid.
    let fee_paid = if equity >= 0 {
        fee
    } else {
        u64::try_from((fee as i128 + equity).max(0)).unwrap_or(0)
    };
    let cut = insurance_share(fee_paid).min(pool.total_liquidity);
    pool.total_liquidity -= cut;
    insurance.balance = insurance.balance.saturating_add(cut);
    pool.cumulative_fees = pool
        .cumulative_fees
        .checked_add(fee_paid)
        .ok_or(FlickPerpsError::MathOverflow)?;

    // Negative equity: LPs collected less than mark-to-market; insurance covers the gap.
    if equity < 0 {
        let shortfall = u64::try_from(-(equity + fee as i128).min(0)).unwrap_or(u64::MAX);
        if shortfall > 0 {
            let available = shortfall.min(insurance.balance);
            if available > 0 {
                insurance.balance -= available;
                insurance.total_covered = insurance.total_covered.saturating_add(available);
                pool.total_liquidity = pool.total_liquidity.saturating_add(available);
                emit!(InsuranceCovered {
                    kind: 0,
                    amount: available,
                    remaining_balance: insurance.balance,
                    timestamp: now,
                });
            }
        }
    }

    if position.is_long {
        market.long_oi = market.long_oi.saturating_sub(close_notional);
    } else {
        market.short_oi = market.short_oi.saturating_sub(close_notional);
    }

    Ok(Settlement {
        exit_price,
        pnl,
        funding,
        fee,
        payout,
    })
}

/// Books a trading fee: 20% to insurance, the rest to LP liquidity.
fn book_fee(pool: &mut Pool, insurance: &mut Insurance, fee: u64) -> Result<()> {
    let cut = insurance_share(fee);
    insurance.balance = insurance
        .balance
        .checked_add(cut)
        .ok_or(FlickPerpsError::MathOverflow)?;
    pool.total_liquidity = pool
        .total_liquidity
        .checked_add(fee - cut)
        .ok_or(FlickPerpsError::MathOverflow)?;
    pool.cumulative_fees = pool
        .cumulative_fees
        .checked_add(fee)
        .ok_or(FlickPerpsError::MathOverflow)?;
    Ok(())
}

/// Moves up to `shortfall` from insurance to LP liquidity (bad debt from a gap past zero equity).
fn cover_shortfall_to_pool(
    pool: &mut Pool,
    insurance: &mut Insurance,
    shortfall: u64,
    _position: Pubkey,
    now: i64,
) -> Result<()> {
    let amount = shortfall.min(insurance.balance);
    if amount == 0 {
        return Ok(());
    }
    insurance.balance -= amount;
    insurance.total_covered = insurance.total_covered.saturating_add(amount);
    pool.total_liquidity = pool
        .total_liquidity
        .checked_add(amount)
        .ok_or(FlickPerpsError::MathOverflow)?;
    emit!(InsuranceCovered {
        kind: 0,
        amount,
        remaining_balance: insurance.balance,
        timestamp: now,
    });
    Ok(())
}

/// Folds the current index into the market's EWMA variance.
fn update_risk(risk: &mut MarketRisk, price: u64, now: i64) {
    if now <= risk.last_ts && risk.last_price != 0 {
        return;
    }
    risk.var_per_sec_1e18 = update_ewma_variance(
        risk.var_per_sec_1e18,
        risk.last_price,
        risk.last_ts,
        price,
        now,
        risk.half_life_secs,
        risk.samples,
    );
    if risk.last_price != 0 {
        risk.samples = risk.samples.saturating_add(1);
    }
    risk.last_price = price;
    risk.last_ts = now;
}

/// Transfers `amount` from the pool vault, signed by the pool PDA.
fn pay_from_vault<'info>(
    vault: &Account<'info, TokenAccount>,
    to: &AccountInfo<'info>,
    pool: &Account<'info, Pool>,
    token_program: &Program<'info, Token>,
    amount: u64,
) -> Result<()> {
    require!(
        vault.amount >= amount,
        FlickPerpsError::InsufficientPoolLiquidity
    );
    let pool_seeds: &[&[u8]] = &[POOL_SEED, &[pool.bump]];
    token::transfer(
        CpiContext::new_with_signer(
            token_program.to_account_info(),
            Transfer {
                from: vault.to_account_info(),
                to: to.clone(),
                authority: pool.to_account_info(),
            },
            &[pool_seeds],
        ),
        amount,
    )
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
        init_if_needed,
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

    #[account(mut, seeds = [INSURANCE_SEED], bump = insurance.bump)]
    pub insurance: Account<'info, Insurance>,

    #[account(mut, seeds = [RISK_SEED, market.key().as_ref()], bump = market_risk.bump)]
    pub market_risk: Account<'info, MarketRisk>,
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

    #[account(mut, seeds = [INSURANCE_SEED], bump = insurance.bump)]
    pub insurance: Account<'info, Insurance>,

    #[account(mut, seeds = [RISK_SEED, market.key().as_ref()], bump = market_risk.bump)]
    pub market_risk: Account<'info, MarketRisk>,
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

    #[account(mut, seeds = [INSURANCE_SEED], bump = insurance.bump)]
    pub insurance: Account<'info, Insurance>,

    #[account(mut, seeds = [RISK_SEED, market.key().as_ref()], bump = market_risk.bump)]
    pub market_risk: Account<'info, MarketRisk>,
}

#[derive(Accounts)]
pub struct InitInsurance<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,

    #[account(
        init,
        payer = payer,
        space = DISCRIMINATOR_LEN + Insurance::INIT_SPACE,
        seeds = [INSURANCE_SEED],
        bump,
    )]
    pub insurance: Account<'info, Insurance>,

    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct InitMarketRisk<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,

    #[account(
        seeds = [MARKET_SEED, &market.market_id.to_le_bytes()],
        bump = market.bump,
    )]
    pub market: Account<'info, Market>,

    #[account(
        init,
        payer = payer,
        space = DISCRIMINATOR_LEN + MarketRisk::INIT_SPACE,
        seeds = [RISK_SEED, market.key().as_ref()],
        bump,
    )]
    pub market_risk: Account<'info, MarketRisk>,

    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct SetRiskParams<'info> {
    pub authority: Signer<'info>,

    #[account(
        seeds = [POOL_SEED],
        bump = pool.bump,
        constraint = pool.authority == authority.key() @ FlickPerpsError::Unauthorized,
    )]
    pub pool: Account<'info, Pool>,

    #[account(
        mut,
        seeds = [RISK_SEED, market_risk.market.as_ref()],
        bump = market_risk.bump,
    )]
    pub market_risk: Account<'info, MarketRisk>,
}

#[derive(Accounts)]
pub struct DecreasePosition<'info> {
    #[account(mut)]
    pub trader: Signer<'info>,

    #[account(mut, seeds = [POOL_SEED], bump = pool.bump)]
    pub pool: Account<'info, Pool>,

    #[account(
        mut,
        seeds = [MARKET_SEED, &market.market_id.to_le_bytes()],
        bump = market.bump,
    )]
    pub market: Account<'info, Market>,

    #[account(
        mut,
        seeds = [POSITION_SEED, market.key().as_ref(), trader.key().as_ref()],
        bump = position.bump,
        constraint = position.owner == trader.key() @ FlickPerpsError::Unauthorized,
        constraint = position.market == market.key() @ FlickPerpsError::Unauthorized,
    )]
    pub position: Account<'info, Position>,

    #[account(mut, constraint = vault.key() == pool.vault @ FlickPerpsError::Unauthorized)]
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

    #[account(mut, seeds = [INSURANCE_SEED], bump = insurance.bump)]
    pub insurance: Account<'info, Insurance>,

    #[account(mut, seeds = [RISK_SEED, market.key().as_ref()], bump = market_risk.bump)]
    pub market_risk: Account<'info, MarketRisk>,
}

#[derive(Accounts)]
pub struct SetTriggers<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,

    #[account(
        seeds = [POSITION_SEED, position.market.as_ref(), owner.key().as_ref()],
        bump = position.bump,
        constraint = position.owner == owner.key() @ FlickPerpsError::Unauthorized,
    )]
    pub position: Account<'info, Position>,

    #[account(
        init_if_needed,
        payer = owner,
        space = DISCRIMINATOR_LEN + TriggerOrder::INIT_SPACE,
        seeds = [TRIGGER_SEED, position.key().as_ref()],
        bump,
    )]
    pub trigger_order: Account<'info, TriggerOrder>,

    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct CancelTriggers<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,

    #[account(
        mut,
        close = owner,
        seeds = [TRIGGER_SEED, trigger_order.position.as_ref()],
        bump = trigger_order.bump,
        constraint = trigger_order.owner == owner.key() @ FlickPerpsError::Unauthorized,
    )]
    pub trigger_order: Account<'info, TriggerOrder>,
}

#[derive(Accounts)]
pub struct ExecuteTrigger<'info> {
    #[account(mut)]
    pub keeper: Signer<'info>,

    /// CHECK: Receives the position and order rents; must be the position owner.
    #[account(mut, constraint = owner.key() == position.owner @ FlickPerpsError::Unauthorized)]
    pub owner: UncheckedAccount<'info>,

    #[account(mut, seeds = [POOL_SEED], bump = pool.bump)]
    pub pool: Account<'info, Pool>,

    #[account(
        mut,
        seeds = [MARKET_SEED, &market.market_id.to_le_bytes()],
        bump = market.bump,
    )]
    pub market: Account<'info, Market>,

    #[account(
        mut,
        close = owner,
        seeds = [POSITION_SEED, market.key().as_ref(), position.owner.as_ref()],
        bump = position.bump,
        constraint = position.market == market.key() @ FlickPerpsError::Unauthorized,
    )]
    pub position: Account<'info, Position>,

    #[account(
        mut,
        close = owner,
        seeds = [TRIGGER_SEED, position.key().as_ref()],
        bump = trigger_order.bump,
        constraint = trigger_order.position == position.key() @ FlickPerpsError::StaleTrigger,
    )]
    pub trigger_order: Account<'info, TriggerOrder>,

    #[account(mut, constraint = vault.key() == pool.vault @ FlickPerpsError::Unauthorized)]
    pub vault: Account<'info, TokenAccount>,

    #[account(
        mut,
        constraint = owner_token.key() != vault.key() @ FlickPerpsError::Unauthorized,
        constraint = owner_token.mint == pool.collateral_mint @ FlickPerpsError::Unauthorized,
        constraint = owner_token.owner == position.owner @ FlickPerpsError::Unauthorized,
    )]
    pub owner_token: Account<'info, TokenAccount>,

    #[account(
        mut,
        constraint = keeper_token.key() != vault.key() @ FlickPerpsError::Unauthorized,
        constraint = keeper_token.mint == pool.collateral_mint @ FlickPerpsError::Unauthorized,
    )]
    pub keeper_token: Account<'info, TokenAccount>,

    /// CHECK: Validated by `read_pyth_price`.
    pub pyth_price: UncheckedAccount<'info>,

    pub token_program: Program<'info, Token>,

    #[account(mut, seeds = [INSURANCE_SEED], bump = insurance.bump)]
    pub insurance: Account<'info, Insurance>,

    #[account(mut, seeds = [RISK_SEED, market.key().as_ref()], bump = market_risk.bump)]
    pub market_risk: Account<'info, MarketRisk>,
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

#[event]
pub struct PositionDecreased {
    pub trader: Pubkey,
    pub market: Pubkey,
    pub close_bps: u16,
    pub closed_notional: u64,
    pub exit_price: u64,
    pub pnl: i128,
    pub funding_owed: i128,
    pub fee: u64,
    pub payout: u64,
    pub remaining_notional: u64,
    pub timestamp: i64,
}

#[event]
pub struct TriggersSet {
    pub position: Pubkey,
    pub take_profit_price: u64,
    pub stop_loss_price: u64,
}

#[event]
pub struct TriggerExecuted {
    pub position: Pubkey,
    pub keeper: Pubkey,
    pub index_price: u64,
    pub exit_price: u64,
    pub pnl: i128,
    pub payout: u64,
    pub keeper_reward: u64,
    pub timestamp: i64,
}

/// `kind`: 0 = negative equity covered to LPs, 1 = winner payout topped up beyond LP liquidity.
#[event]
pub struct InsuranceCovered {
    pub kind: u8,
    pub amount: u64,
    pub remaining_balance: u64,
    pub timestamp: i64,
}
