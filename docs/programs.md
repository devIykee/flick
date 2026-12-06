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

### Instructions

| Instruction | Signer / Access | Args | Checks & Behavior |
| --- | --- | --- | --- |
| `initialize_pool` | `authority` (admin) | `fee_bps: u16` | `fee_bps <= 500` |
| `deposit_pool` | `depositor` (anyone) | `amount: u64` | `amount > 0`, vault & mint match |
| `create_market` | `pool.authority` | `market_id`, `symbol`, `pyth_feed_id`, `max_oi_bps_of_tvl`, `maintenance_margin_bps`, `liquidation_reward_bps`, `kappa_bps_per_hour`, `skew_scale` | `max_oi_bps <= 10_000`, `0 < mm_bps < 10_000`, `liq_reward < mm_bps`, `symbol.len() <= 12` |
| `set_market_paused` | `pool.authority` | `paused: bool` | Emergency pause on new opens (closes & liquidations stay enabled) |
| `accrue_funding` | Permissionless | none | Canonical Pyth Push PDA, owner `rec5EK...5LtFJ`, `Full`, feed ID, `-5 <= age <= 30s`, `conf <= 1%` |
| `open_position` | `trader` | `is_long: bool`, `collateral: u64`, `leverage: u8` | Unpaused, `collateral >= $1`, `1 <= leverage <= 10`, canonical Pyth 30s/1%, `size = net_collateral * leverage`, side OI <= LVR cap, `net_collateral > mm`, `trader_token != vault`, adverse conf-band entry (`price ± conf`) |
| `close_position` | `position.owner` | none | Canonical Pyth 30s/1%, `position.market == market`, `trader_token != vault`, adverse conf-band exit (`price ∓ conf`), payout capped at `collateral + pool.total_liquidity`, closes `Position` PDA |
| `liquidate` | Permissionless (`liquidator`) | none | Canonical Pyth 30s/1%, pure Pyth index price (anti-skew-hunt), `equity < mm`, `reward <= min(target, equity, collateral)`, `liquidator_token != vault`, closes `Position` PDA |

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

### Events

- `PositionOpened { trader, market, is_long, collateral, size_notional, leverage, entry_price, fee, timestamp }`
- `PositionClosed { trader, market, is_long, size_notional, entry_price, exit_price, pnl, funding_owed, fee, payout, timestamp }`
- `PositionLiquidated { trader, liquidator, market, mark_price, equity, reward, timestamp }`
- `FundingAccrued { market, index_price, mark_price, funding_delta, cumulative_funding_long, timestamp }`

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
| `resolve_with_pyth` | Permissionless | none | `!resolved`, `now >= expiry_ts`, `pm_amm_market.owner == PM_AMM_PROGRAM_ID`, canonical Pyth Push Oracle shard-0 PDA + owner `rec5EK...5LtFJ` + `Full` + feed ID + `publish_time >= expiry_ts` + `-5 <= age <= 30s` + `conf <= 1%`, CPIs `pm_amm::resolve_market` signed by `market_authority` PDA |

### Events

- `PredictionResolved { pm_amm_market, resolved_price, strike_price, winning_side, timestamp }`
