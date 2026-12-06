# Hackathon Disclosures & Provenance

## Built During the Hackathon (Dec 6–8, 2026)

- **`programs/flick_perps` (`Dx3TxSdKjXDdBHoizKcLd68WipozJJjZmG6rzmVHe4Rn`):** Built from scratch during the hackathon — shared-pool perpetual futures engine, checked fixed-point math (`u128`/`i128`), Ackerer et al. OI-skewed funding, adverse confidence-band execution, canonical Pyth Push Oracle shard-0 PDA anti-replay gate, LVR per-market OI caps, payout solvency cap, emergency pause, and permissionless pure-index liquidation (hardened through 6 internal security audit passes). Upgrade in source (pending redeploy): position netting, volatility-scaled OI caps, insurance fund, partial close, TP/SL trigger orders (`21/21` Rust unit tests).
- **`programs/flick_resolver` (`8Vy8RbpiB43MSSsg38ekXz9FH7GnaBjv5TVoMiH9UzDj`):** Built from scratch during the hackathon — trustless permissionless Pyth oracle CPI adapter solving `$PREDICT` pm-AMM's centralized-resolution limitation via atomic `create_pyth_market` (0-byte `market_authority` PDA, zero human key) and `resolve_with_pyth`, now pinned to a verified price published in `[expiry, expiry + 2s]` (pending redeploy) (`5/5` Rust unit tests).
- **`packages/sdk` (`@flick/sdk`):** Built from scratch during the hackathon — browser-safe unified TypeScript client wrapping `flick_perps`, `@pm-amm/sdk`, `flick_resolver`, on-chain Pyth `PriceUpdateV2` reads, and fixed-point math (`5/5` unit tests).
- **`apps/web`:** Built from scratch during the hackathon. Current state: design tokens, iOS web polish, PWA manifest, top bar, card stack with live on-chain Pyth prices, live pm-AMM probabilities, sparklines, sentiment bar, "price paused", skeleton, `/api/feed`, swipe physics (projected commit, velocity-driven springs, tint and stamps, skip, desktop buttons and arrow keys, reduced motion), size and positions sheets with live on-chain rows, onboarding with the embedded wallet and one-tap atomic SOL+USDC faucet, the 3-step tutorial, out-of-funds toast. Real devnet trading: perp open and close via `executePerpSwipe` / `closePerpPosition`, prediction swaps via `executePredictionSwipe` with a curve-exact `minOutput` (1% slippage), claim via `claimPredictionWinnings`, and pending / confirmed (explorer link) / failed (tap to retry) toasts.
- **`packages/program-tests`:** Built during the hackathon — LiteSVM integration suite running the built `flick_perps.so` (`8/8`, including the devnet binary for SDK compatibility) and operator scripts (`init-risk-accounts.ts`, `resolve-at-expiry.ts`).
- **`docs/`:** Complete architecture, mathematical design notes, 6-pass security audit log (20 fixes) plus a threat review of the upgrade, program/SDK/UI/build specs, upgrade runbook, 41 colour & greyscale screenshots, and demo guide.

## Pre-Existing Code

- None imported. (`devIykee/fathom` was evaluated conceptually for the shared-pool model, but `flick_perps` was implemented fresh in this repository.)

## Open-Source Components Disclosed

- **`$PREDICT` pm-AMM (`github.com/Mattdgn/pm-amm` / `@pm-amm/sdk@0.2.0`):** MIT License (`Copyright (c) 2026 MattDgn`). Used directly as our live on-chain prediction market AMM on Solana devnet (`GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`) via `@pm-amm/sdk`. pm-AMM program ID verified on devnet on 2026-12-06: `GV1FMG…N16y` is the address bundled in `@pm-amm/sdk@0.2.0` and its 20k+ accounts match that IDL; the `8V872c…MZNj` ID in the pm-amm GitHub repo is an older, separate deployment and is not used. We verified its Rust math suite (52/52 unit tests passing) against Moallemi & Robinson (2024).
- **Anchor (`anchor-lang`, `anchor-spl`):** Apache-2.0.
- **Solana Web3 / SPL Token / Wallet Adapter:** Apache-2.0 / MIT.
- **Pyth Network (`PriceUpdateV2` / Push Oracle / Hermes API):** Apache-2.0.
- **Next.js, Tailwind CSS, Framer Motion, `@number-flow/react`, Lucide:** MIT / ISC.
- **Satoshi typeface (Indian Type Foundry):** ITF Free Font License. Loaded from the Fontshare API, which the licence permits; the font files are not in this repository because the licence bans redistributing them through a public repo.

## Live Solana Devnet Verification Proofs

| Flow | Verified On-Chain Transaction (Devnet) |
| --- | --- |
| `flick_perps` Audit #7 Upgrade (Netting, Vol-Scaled OI, Insurance, Partial Close, TP/SL) | [`3YqjNx...AoE1D`](https://explorer.solana.com/tx/3YqjNxDRHDuUNs4BSNsZVS1vHirhF5Mi6UsuYJY4EJB5vVARKSFeEt65KVUyuw1tnaNQnkCKq1jXPQ5yrGnAoE1D?cluster=devnet) |
| `flick_perps` `Insurance` + `MarketRisk` (SOL/BTC/ETH) Initialization | [`3peqYx...dLvZu`](https://explorer.solana.com/tx/3peqYxnDSJ4BCL6TMiJL51kryEpPQ5Bh3MF8GScRvzCBTQShmjwPjQJgL5zD4o2rpPuY3QRkL6T842NkkTtdLvZu?cluster=devnet) |
| `flick_resolver` Upgrade (`[expiry_ts, expiry_ts + 2s]` Pinned Window) | [`3bXkCL...B433T`](https://explorer.solana.com/tx/3bXkCLxLKW6r91jn5ULhXiEYrrB1xWWdtSosGp1ZLdpuBo6uuWRa7KfNQMuJFWA1NsTZhyenSyLdkJzixZ2B433T?cluster=devnet) |
| Trustless Pyth-Governed `$PREDICT` pm-AMM Creation (`create_pyth_market`, 0 human key) | [`442epY...FL4`](https://explorer.solana.com/tx/442epYtJVzFHv2LrLifgkaXC3rzmxv2RB4vKTLvcC38Zn8wsKG1Ww4m8VbBeVCU251hKRTKykNtEeQcLhoSTLFL4?cluster=devnet) |
| Permissionless Pyth CPI Resolution (`resolve_with_pyth` on `D2fFxL...FwXCA`) | [`3y6LLm...fFr6`](https://explorer.solana.com/tx/3y6LLmo3SxAyKDSxvPwSezHFESC32qYjJfnSyZckyiSXGosFdupctGyVb9aKrk9i7nWj8RB8K3VdgnhuV6eBfFr6?cluster=devnet) |
| `$PREDICT` pm-AMM Claim Winnings (`1 YES = 1 USDC`) | [`2pCjrQ...tXGE`](https://explorer.solana.com/tx/2pCjrQVEHkomhoxtvHJCKL4hkNu6PjEtdhFkz6sddXMhR82kkP5J2s1dxFwuncQhXre6Y8rCK53Nbk2LqVZ7tXGE?cluster=devnet) |
| Fresh Auto-Wallet Perp Open (`$10 · 5x` SOL LONG) | [`3uobgx...7sNcF`](https://explorer.solana.com/tx/3uobgxVey7fz7zL3CyxTn6ZocTyiZFyPYcnoqiroq6gkvpVWdMPJX9vXvDEy3dyWRZE6MCzkazKhHXBNAVp7sNcF?cluster=devnet) |
| Fresh Auto-Wallet Perp Close (PnL + funding settled) | [`3Jubb9...CmcsK`](https://explorer.solana.com/tx/3Jubb9Bo7c5CyZ2YFhvY5Bn3aJ7SBoHxNfTc62tsQPz372ybzgNHJTAestxu5gBSE9dHeCWNdMrKiK1xyynCmcsK?cluster=devnet) |
| Fresh Auto-Wallet `$PREDICT` pm-AMM YES Swipe (`16.09` YES minted) | [`2bXNU8...XXqwS`](https://explorer.solana.com/tx/2bXNU8YyPMb5MbfNZLGJ92tkBBvetKXWJmjrjPGFYNhMkLhcs6nmbchmS12eB7zXQ2aPprC4gqRfS8fVfJnXXqwS?cluster=devnet) |
| Dedicated Faucet Mint Authority Separation (`734ArK...vGRH`) | [`5S1MkH...CpTM`](https://explorer.solana.com/tx/5S1MkHowc8TjF2Ut89DMKe4wWQXLCRsxfPJon9BJkqGYKA1Hy8xuMpTNFHbXLFmU1KZqMvdfuTyrQEqLTQSfCpTM?cluster=devnet) |

## Mocks

- None in the core trading loop. Every perp swipe executes a real Solana devnet transaction against `flick_perps`; every prediction swipe executes a real Solana devnet swap against `$PREDICT` pm-AMM. No simulated signatures or confirmations; every toast reflects a real RPC result.
- Mocked in the feed (tagged `// MOCK` in `apps/web/src/app/api/feed/route.ts`): fallback perp sentiment only when on-chain `long_count + short_count == 0`, prediction card sentiment, and the historical shape of prediction sparklines (which terminate at the real on-chain probability). Everything else on a card is real: on-chain Pyth prices, Hermes 24h perp history, on-chain perp swipe counters, pm-AMM market names, expiries, and reserve-derived probabilities.

## Known Limitations

See [Security, Threat Model & 6-Pass Audit Log](security.md#remaining-known-limitations-honest-disclosures).

- **Devnet oracle cadence:** `flick_perps` requires the sponsored Pyth `PriceUpdateV2` account to be at most 30s old. Measured on 2026-12-06 over 90s, devnet updated SOL every 51–90s, BTC every 62–101s, ETH every ~300s (fresh 60% / 30% / 30% of samples). Perp cards show "price paused" and block swipes outside those windows; opens and closes only land inside them. Posting a fresh Pyth update in the trade transaction would remove this.
- **Program fixes awaiting upgrade:** position netting, volatility-scaled OI caps, insurance fund, partial close and TP/SL, and resolution pinned to the expiry second are built and tested in source (Rust unit tests plus LiteSVM integration tests on the built `.so`), but devnet still runs the previous binaries until the upgrade authority redeploys ([upgrade.md](upgrade.md)). Until then a second open on the same perp market still fails, and the positions sheet hides partial close and TP/SL.
