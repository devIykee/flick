# Anchor Programs Reference

## 1. `flick_perps`

- **Devnet Program ID:** `Dx3TxSdKjXDdBHoizKcLd68WipozJJjZmG6rzmVHe4Rn`
- **Unified Collateral Mint (Devnet Mock USDC):** `8Z4XUCWgWRiqVwSERyTa6fjoWo3bTvb7nwm2oDZcNiBj`
- **Pool Admin Authority:** `5XWy2uxzbMWnfv9smCbSsVhgZvdVtsp1Yor2NMZzaJ2`
- **Source:** `programs/flick_perps/src/`

### Accounts & PDA Seeds

| Account | PDA Seeds | Key Fields |
| --- | --- | --- |
| `Pool` | `["pool"]` | `authority`, `collateral_mint`, `vault`, `total_liquidity`, `fee_bps`, `cumulative_fees`, `bump`, `vault_bump` |
| `Vault` (SPL TokenAccount) | `["vault"]` | `mint = collateral_mint`, `authority = pool` |
| `Market` | `["market", market_id.to_le_bytes()]` | `market_id`, `symbol`, `pyth_feed_id`, `max_oi_bps_of_tvl`, `maintenance_margin_bps`, `liquidation_reward_bps`, `kappa_bps_per_hour`, `skew_scale`, `long_oi`, `short_oi`, `cumulative_funding_long`, `last_funding_ts`, `long_count`, `short_count`, `paused` |
| `Position` | `["position", market.key(), trader.key()]` | `owner`, `market`, `is_long`, `collateral`, `size_notional`, `leverage`, `entry_price`, `entry_funding`, `opened_at` |
| `Insurance` | `["insurance"]` | `balance` (inside the vault, never in `total_liquidity`), `total_covered` |
| `MarketRisk` | `["risk", market.key()]` | `var_per_sec_1e18` (EWMA), `last_price`, `last_ts`, `samples`, `target_var_per_sec_1e18`, `half_life_secs`, `min_cap_scale_bps` |
| `TriggerOrder` | `["trigger", position.key()]` | `owner`, `position`, `market`, `position_opened_at`, `take_profit_price`, `stop_loss_price` |

### Instructions

| Instruction | Signer / Access | Args | Checks & Behavior |
| --- | --- | --- | --- |
| `initialize_pool` | `authority` (admin) | `fee_bps: u16` | `fee_bps <= 500` |
| `deposit_pool` | `depositor` (anyone) | `amount: u64` | `amount > 0`, vault & mint match |
| `create_market` | `pool.authority` | `market_id`, `symbol`, `pyth_feed_id`, `max_oi_bps_of_tvl`, `maintenance_margin_bps`, `liquidation_reward_bps`, `kappa_bps_per_hour`, `skew_scale` | `max_oi_bps <= 10_000`, `0 < mm_bps < 10_000`, `liq_reward < mm_bps`, `symbol.len() <= 12` |
| `set_market_paused` | `pool.authority` | `paused: bool` | Emergency pause on new opens (closes & liquidations stay enabled) |
| `accrue_funding` | Permissionless | none | Canonical Pyth Push PDA, owner `rec5EK...5LtFJ`, `Full`, feed ID, `-5 <= age <= 30s`, `conf <= 1%` |
| `open_position` | `trader` | `is_long: bool`, `collateral: u64`, `leverage: u8` | Unpaused, `collateral >= $1`, `1 <= leverage <= 10`, canonical Pyth 30s/1%, `size = net_collateral * leverage`, side OI <= **volatility-scaled** LVR cap, combined collateral `> mm`, `trader_token != vault`, adverse conf-band entry (`price ± conf`). Same side as an open position: adds to it (notional-weighted entry and funding snapshot, effective leverage recomputed). Opposite side: settles the old position in full, then opens the new side. 20% of the fee funds `Insurance`. |
| `close_position` | `position.owner` | none | Canonical Pyth 30s/1%, `position.market == market`, `trader_token != vault`, adverse conf-band exit (`price ∓ conf`), payout capped at `collateral + pool.total_liquidity`, closes `Position` PDA. Optional trailing account `[trigger_order]`: the position's `TriggerOrder` is closed with it (rent to the trader), so a same-second reopen never inherits it |
| `liquidate` | Permissionless (`liquidator`) | none | Canonical Pyth 30s/1%, pure Pyth index price (anti-skew-hunt), `equity < mm`, `reward <= min(target, equity, collateral)`, `liquidator_token != vault`, negative equity covered to LPs from `Insurance`, closes `Position` PDA. Optional trailing accounts `[trigger_order, owner]`: closes the order, rent to the owner |
| `decrease_position` | `position.owner` | `close_bps: u16` (1–9999) | Settles that share (PnL, funding, fee, insurance) at the conf-band exit and keeps the rest at the same entry; the remainder must stay above maintenance margin |
| `set_triggers` | `position.owner` | `take_profit_price: u64`, `stop_loss_price: u64` (0 = off) | At least one set; with both, TP on the profitable side of SL. Records `position.opened_at` so the order can never close a later position at the same PDA |
| `cancel_triggers` | order owner | none | Closes the order, refunds rent |
| `execute_trigger` | Permissionless (`keeper`) | none | Order matches the position and its `opened_at`, Pyth 30s/1%, long: `price >= tp` or `<= sl` (short reversed). Closes the position at the conf-band exit; keeper earns 0.10 USDC from the payout, owner gets the rest and both rents |
| `init_insurance` / `init_market_risk` | Permissionless payer | none | One-time creation with fixed defaults |
| `set_risk_params` | `pool.authority` | `target_var_per_sec_1e18: u128`, `half_life_secs: u32`, `min_cap_scale_bps: u16` | `target > 0`, `half_life >= 60`, `1 <= min_scale <= 10_000` |

Close, liquidate, decrease and execute_trigger take `Insurance` and `MarketRisk` after their original accounts; open does too. Upgrade steps: [upgrade.md](upgrade.md).

**Volatility-scaled cap:** every oracle read folds `r²/Δt` (simple return over elapsed seconds) into an EWMA with weight `Δt/(τ+Δt)`, `τ = half_life/ln 2`. The effective cap is `max_oi_bps × clamp(target_var / var, min_scale, 1)`.

**Insurance:** 20% of every open and close fee is booked to `Insurance` instead of LP liquidity. Negative equity at close or liquidation (a gap past zero) is paid from it to LPs; a winner's payout beyond `collateral + LP liquidity` is topped up from it before the cap applies. Events: `InsuranceCovered { kind: 0 = shortfall to LPs, 1 = winner top-up }`.

### Error Codes (`FlickPerpsError`)

- `MathOverflow` — checked arithmetic overflow/underflow
- `InvalidLeverage` — leverage outside `1..=10`
- `ZeroCollateral` — collateral `< $1` or net collateral after fee `<= maintenance_margin`
- `OpenInterestCapExceeded` — side OI would exceed `pool.total_liquidity * max_oi_bps_of_tvl / 10_000`
- `InvalidOracleOwner` — `pyth_price` account not owned by `rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ`
- `InvalidOracleAccount` — malformed `PriceUpdateV2` or non-`Full` verification
- `OracleFeedMismatch` — `pyth_price` key != canonical Pyth Push Oracle shard-0 PDA or embedded `feed_id` mismatch
- `OraclePriceStale` — `now - publish_time > 30` or `< -5`
- `OracleConfidenceTooWide` — `conf * 10_000 > price * 100` (> 1%)
- `InvalidOraclePrice` — non-positive price or un-normalizable exponent
- `PositionHealthy` — `equity >= maintenance_margin` on `liquidate`
- `Unauthorized` — invalid admin, token owner, vault self-transfer, or market mismatch
- `MarketPaused` — `market.paused == true`
- `InsufficientPoolLiquidity` — vault cannot cover payout
- `InvalidCloseBps` — `decrease_position` with `close_bps` outside `1..=9_999` (use `close_position` for 100%)
- `PositionWouldBeUnhealthy` — what a partial close leaves would be at or below maintenance margin
- `InvalidTriggerPrices` — `set_triggers` with both prices 0, or take-profit on the losing side of stop-loss
- `TriggerNotReached` — `execute_trigger` while neither price has been crossed
- `StaleTrigger` — the order was set on an earlier position at this PDA (flipped or reopened since)
- `InvalidRiskParams` — `set_risk_params` out of range

### Events

- `PositionOpened { trader, market, is_long, collateral, size_notional, leverage, entry_price, fee, timestamp }`
- `PositionClosed { trader, market, is_long, size_notional, entry_price, exit_price, pnl, funding_owed, fee, payout, timestamp }`
- `PositionLiquidated { trader, liquidator, market, mark_price, equity, reward, timestamp }`
- `FundingAccrued { market, index_price, mark_price, funding_delta, cumulative_funding_long, timestamp }`
- `PositionDecreased { trader, market, close_bps, closed_notional, exit_price, pnl, funding_owed, fee, payout, remaining_notional, timestamp }`
- `TriggersSet { position, take_profit_price, stop_loss_price }`
- `TriggerExecuted { position, keeper, index_price, exit_price, pnl, payout, keeper_reward, timestamp }`
- `InsuranceCovered { kind, amount, remaining_balance, timestamp }` — `kind` 0 = negative equity paid to LPs, 1 = winner payout topped up beyond LP liquidity

A flip (opposite-side `open_position` on an open position) emits `PositionClosed` for the old side, then `PositionOpened` for the new one. A same-side add emits `PositionOpened` with the added amounts only; the account holds the combined totals.

---

## 2. `flick_resolver`

- **Devnet Program ID:** `8Vy8RbpiB43MSSsg38ekXz9FH7GnaBjv5TVoMiH9UzDj`
- **Target pm-AMM Program ID:** `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y` (`$PREDICT` pm-AMM, devnet & mainnet)
- **Source:** `programs/flick_resolver/src/lib.rs`

### Accounts & PDA Seeds

| Account | PDA Seeds | Key Fields |
| --- | --- | --- |
| `ResolverConfig` | `["resolver", pm_amm_market.key()]` | `pm_amm_market`, `pyth_feed_id`, `strike_price`, `expiry_ts`, `resolved`, `winning_side`, `resolved_price`, `bump`, `authority_bump` |
| `market_authority` (0-byte signer PDA) | `["authority", pm_amm_market.key()]` | System-owned 0-byte PDA that signs `pm_amm::initialize_market` and `pm_amm::resolve_market` |

### Instructions

| Instruction | Signer / Access | Args | Checks & Behavior |
| --- | --- | --- | --- |
| `create_pyth_market` | `payer` (anyone) | `market_id`, `end_ts`, `name`, `initial_price_bps`, `pyth_feed_id`, `strike_price` | Atomically funds `market_authority` PDA, CPIs `pm_amm::initialize_market` (sole resolution authority = `market_authority`, zero human key, zero front-running), refunds unused rent, initializes `ResolverConfig` |
| `resolve_with_pyth` | Permissionless | none | `!resolved`, `now >= expiry_ts`, `pm_amm_market.owner == PM_AMM_PROGRAM_ID`, a `PriceUpdateV2` owned by `rec5EK...5LtFJ` with `Full` verification + feed ID + `conf <= 1%` + `publish_time ∈ [expiry_ts, expiry_ts + 2s]`, CPIs `pm_amm::resolve_market` signed by `market_authority` PDA. Any posted update qualifies (authenticity is the receiver's Wormhole verification); only the expiry window is accepted, so replay is harmless. `packages/program-tests/scripts/resolve-at-expiry.ts` posts the Hermes update for the expiry second and resolves in one batch. |

### Events

- `PredictionResolved { pm_amm_market, resolved_price, strike_price, winning_side, timestamp }`
