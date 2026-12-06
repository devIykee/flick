# Program Upgrade Runbook (2026-12-06: insurance, volatility caps, position netting, TP/SL, pinned resolution)

Who: the holder of the upgrade authority `5XWy2uxzbMWnfv9smCbSsVhgZvdVtsp1Yor2NMZzaJ2`. Order matters: the web app and SDK work against both the old and the new program (see "Compatibility"), so there is no downtime window to coordinate.

## 1. Build and test

```bash
cd programs/flick_perps && cargo build-sbf && cd ../flick_resolver && cargo build-sbf && cd ../..
cargo test --manifest-path programs/Cargo.toml          # 26 Rust unit tests
pnpm --filter @flick/sdk build && pnpm --filter @flick/program-tests test   # 8 LiteSVM integration tests on the built .so
```

Both binaries are SBF v3 (`e_flags = 3`), the same as the programs currently deployed.

## 2. Extend program data, then deploy

The deployed program-data accounts are sized to the old binaries.

| Program | Deployed data | New `.so` | Extend by at least |
| --- | --- | --- | --- |
| `flick_perps` `Dx3TxS…e4Rn` | 354,653 B (354,608 B binary) | 489,632 B | 135,024 B |
| `flick_resolver` `8Vy8Rb…UzDj` | 216,877 B (216,832 B binary) | 216,968 B | 136 B |

```bash
solana program extend Dx3TxSdKjXDdBHoizKcLd68WipozJJjZmG6rzmVHe4Rn 140000 -u devnet --keypair <5XWy keypair>
solana program deploy programs/target/deploy/flick_perps.so --program-id Dx3TxSdKjXDdBHoizKcLd68WipozJJjZmG6rzmVHe4Rn \
  --upgrade-authority <5XWy keypair> -u devnet
solana program extend 8Vy8RbpiB43MSSsg38ekXz9FH7GnaBjv5TVoMiH9UzDj 1024 -u devnet --keypair <5XWy keypair>
solana program deploy programs/target/deploy/flick_resolver.so --program-id 8Vy8RbpiB43MSSsg38ekXz9FH7GnaBjv5TVoMiH9UzDj \
  --upgrade-authority <5XWy keypair> -u devnet
```

## 3. Create the new accounts (permissionless, once)

```bash
KEEPER_KEYPAIR=<any funded devnet keypair> pnpm --filter @flick/program-tests exec tsx scripts/init-risk-accounts.ts
```

Creates `Insurance` (`["insurance"]`) and `MarketRisk` (`["risk", market]`) for markets 0–2 with defaults: target variance = 100% annualized volatility, 1h half-life, cap floor 25% of base. The pool authority can tune each market with `set_risk_params`.

Until this runs, the upgraded program rejects trades (the new accounts are required). The web app hides partial close and TP/SL until `Insurance` exists.

## 4. Keepers

- **TP/SL:** set `KEEPER_SECRET_KEY` (JSON byte array of a devnet keypair holding some SOL) and `CRON_SECRET` in Vercel, then call `GET /api/keeper` with `Authorization: Bearer $CRON_SECRET` every minute from any scheduler. Vercel's own cron runs at most daily on Hobby, so use an external pinger there. The app also executes the user's own triggers whenever it is open.
- **Prediction resolution:** after a market's expiry, run
  `PYTH_API_KEY=… KEEPER_KEYPAIR=… pnpm --filter @flick/program-tests exec tsx scripts/resolve-at-expiry.ts <pm-AMM market>`.
  It posts the Hermes update published at the expiry second and resolves against it in one batch.

## Compatibility

- Existing `Pool`, `Market` and `Position` accounts keep their layout; open positions survive the upgrade and close normally.
- Updated SDK builders append the new accounts at the end. The old program ignores trailing accounts, which the integration suite checks against the binary dumped from devnet on 2026-12-06 (`packages/program-tests/fixtures`).
- `resolve_with_pyth` no longer accepts "the canonical feed whenever someone calls"; use the script above.
