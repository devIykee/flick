# Security & Known Limitations

## Audit Status

- **Not audited.** Neither `flick_perps` nor `flick_resolver` has undergone a third-party security audit. Both are devnet hackathon deployments holding test collateral only.
- The underlying `$PREDICT` pm-AMM (`GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`) is also unaudited on third-party audit grounds, though validated by 216+ Rust/TS/Python reference tests.

## Trust Assumptions & Admin Keys

- **`flick_perps` (`pool.authority`):** `5XWy2uxzbMWnfv9smCbSsVhgZvdVtsp1Yor2NMZzaJ2`. Can create new markets and pause markets (`set_market_paused`). Cannot arbitrarily withdraw trader collateral from `vault` (vault transfers are only executed inside `close_position` to `position.owner` and `liquidate` to `liquidator`).
- **Dedicated Faucet Mint Authority:** `734ArKwPVRBfVZn1g513hrKPgagTUepmT6XBg9XWvGRH`. Holds *only* SPL `MintTokens` authority on devnet mock USDC (`8Z4XUC...cNiBj`) and gas SOL — isolated from program upgrade and pool admin keys.
- **`flick_resolver`:** Permissionless. Once `register_market` binds a `pm_amm_market` to `(pyth_feed_id, strike_price, expiry_ts)`, no admin key can override the outcome; resolution depends strictly on the Pyth `PriceUpdateV2` account at `now >= expiry_ts`.
- **`$PREDICT` pm-AMM upgrade authority:** Controlled by the `$PREDICT` / Spark team on devnet and mainnet.

## Oracle Risks

- **Pyth staleness & confidence:** Both `flick_perps` and `flick_resolver` reject any `PriceUpdateV2` account with `now - publish_time > 30s`, `conf / price > 1%`, non-`Full` verification, wrong owner, or wrong `feed_id`.
- **Jump risk:** If spot gaps sharply across liquidation levels during a Pyth outage (>30s), positions may settle with bad debt absorbed by the shared pool (`pool.total_liquidity`).
- **Resolution timing:** `resolve_with_pyth` reads the live Pyth price at the moment the first caller invokes it (`now >= expiry_ts`), not an historical TWAP at exact `expiry_ts`. A keeper should call `resolve_with_pyth` promptly at expiry; if delayed, the price at resolution time determines the outcome.

## Known Attack Surfaces & Limitations

1. **Single active position per `(market, trader)`:** Opening a second position on the same perp market while one is open will fail at PDA `init`; the user must close the existing position first.
2. **Static LVR OI caps:** `max_oi_bps_of_tvl` (default 50%) bounds directional exposure per market, but does not dynamically tighten during extreme volatility regimes.
3. **No partial closes or TP/SL:** Intentionally omitted per product spec (one card, one call, one flick).
4. **Shared-pool bad debt:** Under extreme 10x gaps past 0 equity, pool LPs absorb losses up to `total_liquidity`.
5. **Devnet mock USDC & auto-generated browser wallet:** Devnet faucet mints test tokens with no real economic value. To deliver zero-popup native mobile UX on devnet, `apps/web` auto-generates an Ed25519 keypair in browser `localStorage` (`flick_devnet_wallet_v1`); mainnet production would replace this with passkey/MPC embedded wallets (e.g. Turnkey or Privy).
