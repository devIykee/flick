# Program Upgrade Runbook (2026-12-06: insurance, volatility caps, position netting, TP/SL, pinned resolution)

Who: the holder of the upgrade authority `5XWy2uxzbMWnfv9smCbSsVhgZvdVtsp1Yor2NMZzaJ2`. Order matters: the web app and SDK work against both the old and the new program (see "Compatibility"), so there is no downtime window to coordinate.

## 1. Build and test

```bash
cd programs/flick_perps && cargo build-sbf && cd ../flick_resolver && cargo build-sbf && cd ../..
cargo test --manifest-path programs/Cargo.toml          # 26 Rust unit tests
pnpm --filter @flick/sdk build && pnpm --filter @flick/program-tests test   # 10 LiteSVM integration tests on the built .so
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

## 4. Keepers and oracle pushes

Set these in Vercel (Production), then redeploy the web app:

| Variable | Value |
| --- | --- |
| `PYTH_API_KEY` | Pyth Hermes key (Bearer). Also enables sparklines and 24h change. |
| `PYTH_HERMES_URL` | `https://hermes.pyth.network` (optional, that is the default) |
| `KEEPER_SECRET_KEY` | JSON byte array of a fresh devnet keypair (`solana-keygen new -o keeper.json`). Fund it with SOL; the faucet route funds a new address with `0.10 SOL` + `$500` mock USDC once. It pays for price pushes (≈0.00003 SOL per three-feed push), resolutions, new markets, and `/admin` SPL Memo v2 community approvals, and earns 0.10 USDC per executed TP/SL. |
| `CRON_SECRET` | any long random string (`openssl rand -hex 32`) |
| `ADMIN_SECRET` | optional, a different long random string for `/admin`; without it `/admin` accepts `CRON_SECRET` |
| `FAUCET_AUTHORITY_SECRET_KEY` | already set for the faucet (`0.10 SOL` + `$500` mock USDC); `/admin` and rolling markets also use it to mint test USDC to the keeper |
| `NEXT_PUBLIC_SOLANA_RPC_URL` | a Helius (or other) devnet RPC URL. Without it the app uses public devnet RPC, which rate-limits (429) |
| `ROLLING_MARKETS` | optional; `off` stops the keeper creating price markets |
| `SPORTS_MARKETS` | optional; `off` stops the keeper creating football / NBA / NFL / NHL markets |
| `SPORTSDB_API_KEY` | optional; TheSportsDB key. Defaults to the public test key `123` (~1 fixture per request) |
| `WORLD_API_KEY` | optional; World (`world.xyz`) API key. Live on production: mirrors World's busiest active events (`6e9` ids), shows World's price beside flick's, and prices sports markets |
| `PANTA_API_KEY` | optional; Panta API key (register at panta.market, then mint a key). Mirrors Panta's markets (`8e9` ids) as tradable cards and shows Panta's price beside flick's, with `"Powered by Panta"` credit |
| `MIRROR_MARKETS` | optional; `off` stops the keeper mirroring World, Polymarket (`9e9` ids), and Panta markets |
| `KEEPER_ADDRESS` | optional; the keeper's public key, used by `/api/feed` to list keeper-owned sports/mirrored markets and read keeper-signed SPL Memo v2 community approvals even without `KEEPER_SECRET_KEY`. Defaults to `5MBpd9…7hvp` |

The app also runs a keeper round in the background while people use it (`/api/feed`, at most once per instance every 4 minutes), so markets keep flowing even before the schedule below is set up. For a steady cadence when nobody has the app open, add the same `CRON_SECRET` as a GitHub Actions repository secret. `.github/workflows/keeper.yml` calls `GET /api/keeper` every 5 minutes (set the repository variable `KEEPER_URL` if the app is not at `flickperps.vercel.app`). Trigger it once by hand from the Actions tab to check.

- **TP/SL:** the keeper executes crossed orders; the app also executes the user's own whenever it is open.
- **Prediction resolution:** the keeper resolves every expired `flick_resolver` market at its expiry price, plus finished sports and mirrored World / Polymarket / Panta markets. By hand:
  `PYTH_API_KEY=… KEEPER_KEYPAIR=… pnpm --filter @flick/program-tests exec tsx scripts/resolve-at-expiry.ts <pm-AMM market>`.
- **Verified 2026-12-06:** a test market (`DyPL1e…xuQC`, SOL above $62 at 21:58:00 UTC) was resolved by `/api/keeper` alone: Pyth 61.48 at the expiry second, NO wins ([`4GncHN…KEsy`](https://explorer.solana.com/tx/4GncHNigBbbNoabDK4evaqv8HfmGcHx1oXGsemvUe3XHKu6xKo72r7popG8XCFChiYDtooF1Z9pz4nvvQ5vEKesy?cluster=devnet): post update → `resolve_with_pyth` → `resolve_market` in one transaction).
- **Oracle freshness:** `/api/push-prices` keeps the three sponsored Pyth accounts under 30s old while anyone has the app open.

## 5. Admin Studio (`/admin`)

Open `/admin`, enter `ADMIN_SECRET` (kept in that tab's session storage only). Designed in a Medium-inspired editorial layout (with a Light/Dark toggle) organized into five tabs:

- **Overview:** 4-up KPI strip (Keeper 1% fee wallet balance & fee-earning pool count, pm-AMM vault liquidity & live markets, Perps cumulative fees & TVL/Insurance, Action Needed counts), a complete **Trading Fees & Revenue** breakdown (including exact USDC accrued in keyless `flick_resolver` PDA fee ATAs), Perp OI-to-cap progress bars, Pyth oracle freshness, Keeper SOL runway, and 1-click **Run Keeper / Push Pyth / + Sports / + World-Mirror / Mint $1,000 Test USDC** actions.
- **Review Queue:** Dedicated moderation stream for user-created Custom Questions (`5_000_000_000..5_999_999_999`) with `Preview Card ↗`, Explorer links, and on-chain keeper-signed SPL Memo v2 **`Approve for Public Feed`** / **`Hide`** (`approve-market`).
- **All Markets:** Searchable, filterable directory of **every** Flick `$PREDICT` pm-AMM market (`Pyth`, `Sports`, `World`, `Polymarket`, `Panta`, `Community`, `Awaiting Settle`) with 1-click `Resolve Pyth`, manual **`Settle YES` / `Settle NO`** override (`resolve-keeper-market`) for expired keeper-owned Sports/Mirror markets, `+$100` liquidity top-ups, and `Approve` / `Hide`.
- **Create Market:** Centered composer to preview Black-Scholes `Φ(d₂)` terms and publish trustless `flick_resolver` Pyth markets (`0.06 SOL` on hand, ≈ `0.028` kept as rent). Verified on devnet 2026-12-07: `BytUJS…Vbdm` created ([`3WtKoA…viyE`](https://explorer.solana.com/tx/3WtKoAdcJqfyENRfi17TpdZ48FsiaiAoMfEQS7QEkDB1sBMv1g3e5uEvw1c8jy8wu2L5cjK1pZTDDkAB4rj5viyE?cluster=devnet)), seeded, and resolved ([`5cP8KE…3vKX`](https://explorer.solana.com/tx/5cP8KEqTesoqgWF584LmmBVY7KNiCDhwmFDq97ZtFaeBFAN5aJcUTvJ6Eb3LwkTEDxBx1iTpZzaNfpam7DnG3vKX?cluster=devnet)).
- **Activity:** Chronological session log with clickable Solana Explorer transaction chips and JSON outputs.

## 6. New markets (script)

```bash
PYTH_API_KEY=… KEEPER_KEYPAIR=<funded keypair with mock USDC> LIQUIDITY_USD=100 \
  pnpm --filter @flick/program-tests exec tsx scripts/create-markets.ts SOL:2026-12-11T16:00:00Z BTC:2026-12-11T16:00:00Z
```

Strike = spot rounded (SOL $1, BTC $500, ETH $25); opening probability = Black-Scholes `Φ(d₂)` with σ from 24 hourly Pyth returns, clamped to 5–95%. pm-AMM rejects markets shorter than about an hour. Live since 2026-12-06:

| Market | Resolves (UTC) | pm-AMM market |
| --- | --- | --- |
| will SOL be above $62 by monday 6pm UTC? | Mon Dec 7 18:00 | `Cm9Qx4baiAGqkieTGUeswc6h5QrCrTDzw69yPNuqU5LJ` |
| will SOL be above $62 by friday 4pm UTC? | Fri Dec 11 16:00 | `3LeiR3bQaQ8tZH2fL7QEcBtw3Yph7dBf1pjGEtpZYknj` |
| will BTC be above $46,500 by friday 4pm UTC? | Fri Dec 11 16:00 | `AMM6eUaanaFTkpPQ52twq3ew4v9J8nWz9ML5KBcuCT2t` |
| will ETH be above $1,450 by friday 4pm UTC? | Fri Dec 11 16:00 | `2iocZZGUZisi6Z6wRRSFgePr4cAvjCrmPBQAgiLsHxHD` |

## 7. Deployed 2026-12-07 (audit #8): TP/SL order closed with its position

`close_position` and `liquidate` now close the position's `TriggerOrder` when it is passed as a trailing account (`liquidate`: `[trigger_order, owner]`, rent to the owner). The SDK always passes it. Deployed in [`34osju…MAHQR7`](https://explorer.solana.com/tx/34osjuqDz7QAsWYThtBE3djSHNnWbreoGMwoyFAXQpKBpmry8hhdtCD834MjAVm5ZuFPW6dUhJ1UTbgeNJMAHQR7?cluster=devnet); on 2026-12-07 the live program data matched `programs/target/deploy/flick_perps.so` byte for byte (sha256 prefix `f19942651244f74a`). `packages/program-tests` covers it: "a close and reopen in the same second does not inherit the old TP/SL".

## Compatibility

- Existing `Pool`, `Market` and `Position` accounts keep their layout; open positions survive the upgrade and close normally.
- Updated SDK builders append the new accounts at the end. The old program ignores trailing accounts, which the integration suite checks against the binary dumped from devnet on 2026-12-06 (`packages/program-tests/fixtures`).
- `resolve_with_pyth` no longer accepts "the canonical feed whenever someone calls"; use the script above.
