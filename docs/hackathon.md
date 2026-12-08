# Hackathon Disclosures & Provenance

## Built During the Hackathon (Dec 6–8, 2026)

- **`programs/flick_perps` (`Dx3TxSdKjXDdBHoizKcLd68WipozJJjZmG6rzmVHe4Rn`):** Built from scratch during the hackathon — shared-pool perpetual futures engine, checked fixed-point math (`u128`/`i128`), Ackerer et al. OI-skewed funding, adverse confidence-band execution, canonical Pyth Push Oracle shard-0 PDA anti-replay gate, LVR per-market OI caps, payout solvency cap, emergency pause, and permissionless pure-index liquidation (hardened through 8 internal security audit passes). Upgraded on devnet 2026-12-06 and 2026-12-07 (audits #7–#8): position netting, volatility-scaled OI caps, insurance fund, partial close, TP/SL trigger orders, and `close_position` / `liquidate` closing the position's TP/SL order with it.
- **`programs/flick_resolver` (`8Vy8RbpiB43MSSsg38ekXz9FH7GnaBjv5TVoMiH9UzDj`):** Built from scratch during the hackathon — trustless permissionless Pyth oracle CPI adapter solving `$PREDICT` pm-AMM's centralized-resolution limitation via atomic `create_pyth_market` (0-byte `market_authority` PDA, zero human key) and `resolve_with_pyth`, pinned to a verified price published in `[expiry, expiry + 2s]` (upgraded on devnet 2026-12-06).
- **`packages/sdk` (`@flick/sdk`):** Built from scratch during the hackathon — browser-safe unified TypeScript client wrapping `flick_perps`, `@pm-amm/sdk`, `flick_resolver`, on-chain Pyth `PriceUpdateV2` reads, and fixed-point math (5 unit tests).
- **`apps/web`:** Built from scratch during the hackathon. Calm Medium-inspired editorial visual craft (**Satoshi** variable typography everywhere, Medium light default + Medium Dark + 5 additional WCAG-checked themes = 7 themes applied before first paint, 5-layer cards with framed 16:9 media windows, smooth Bezier sparklines, unified thumb-zone Action Dock on mobile & desktop, browse-first onboarding + Confirmation Gate / Instant Mode, floating pill toasts, mobile `LandscapeGuard`) over 120fps swipe physics, indexed `memcmp` offset-48 pm-AMM reads (~99% less RPC bandwidth, ~20–35× faster cold queries), Vercel Edge SWR caching, and live on-chain Pyth prices & pm-AMM odds. Full devnet trading (perp open / close / partial close / TP-SL, prediction buy / **early Sell** / claim), user-created `$PREDICT` pm-AMM markets (`CreateMarketSheet` with `$50 · $100 · $250` + custom `$10–$10,000` liquidity: Mode A trustless Pyth price targets with `/api/propose-terms` Black-Scholes preview + Mode B creator-owned custom questions earning 1% creator fees natively, live via direct share link and gated from the public feed until approved via keeper-signed SPL Memo v1 tagged with `APPROVALS_INDEX_KEY` + Neon Postgres in `/admin`), passkey wallet (WebAuthn PRF with Android/iOS two-step recovery + **Import Private Key**), ranked diversified feed with live card slotting, sports & World / Polymarket / Panta mirrored markets, research-grounded social layer (`@usernames` via Neon Postgres / SPL Memo v1 `HANDLES_INDEX_KEY`, deep-linked `/api/og` Call Receipts, `/api/trader` in-app open book with private Follow & anti-herd Mirror/Fade, 100% on-chain SPL Memo v1/v2 skin-in-the-game Takes, Blind Mode + post-swipe crowd contrast, and skill-first `/api/leaderboard` ranked by Bayesian-shrunk Brier & leverage-adjusted ROI), verifiable on-chain traction metrics (`/api/stats`), `/api/push-prices`, `/api/keeper`, `/api/market`, `/api/candles`, `/api/history`, `/api/spot`, `/api/phoenix`, and the zero-flash `/admin` Writing Studio (with 1-click Copy Keeper Address & Send USDC).
- **`packages/program-tests`:** Built during the hackathon — LiteSVM integration suite running the built `flick_perps.so` (10 tests, including the devnet binary for SDK compatibility) and operator scripts (`create-markets.ts`, `init-risk-accounts.ts`, `resolve-at-expiry.ts`).
- **`docs/`:** Architecture, design notes with the research behind each choice, a **14-pass security & quality audit log (28 fixes)** + system-wide optimization pass with threat reviews of the program upgrade and the web / operator surfaces, program / SDK / UI / build specs, partners and data sources, operations runbook, colour and greyscale screenshots, and a demo guide.

## Why `$PREDICT` pm-AMM & Live On-Chain Traction (`/api/stats`)

- **Why pm-AMM (and not CLOB / LMSR / CPMM / parimutuel):** A mobile swipe-to-predict app with long-tail sports, world events, and user-created questions cannot rely on order books (empty books on new questions) or parimutuel pools (no live probabilities, no early exit). Unlike `x·y = k` CPMMs that bleed LPs as binary tokens converge toward `0` or `1`, Paradigm's dynamic pm-AMM decays liquidity as `L_t = L_0 √(T − t)` to maintain constant expected LVR across the market's lifetime. It gives Flick instant two-sided liquidity from `$50–$250` seed capital (customizable `$10–$10,000`), exact accrued-curve early **Sell** (`yesToUsdc` / `noToUsdc`), trustless Pyth CPI resolution via `flick_resolver`, and native **1% creator fees** (`creator_usdc`) for user-created markets.
- **Verifiable On-Chain Devnet Traction (snapshot from `GET https://flickperps.vercel.app/api/stats` on 2026-12-08):**
  - **`$PREDICT` pm-AMM (`GV1FMG…N16y`):** **134 Flick markets created** (**76 active**, **42 resolved** — 46 trustless Pyth, 28 sports, 55 World/Polymarket/Panta mirrors, 1 approved community custom market), **\$17,229.24 USDC** live vault liquidity, **16 unique outcome-token holders**, **133 observed market transactions** across sampled pools, `200 bps` swap fee (`100 bps` creator share).
  - **`flick_perps` (`Dx3TxS…He4Rn`):** **\$500,003.30** pool TVL, real devnet perp opens/closes, partial closes, and TP/SL trigger orders.

## Pre-Existing Code

- None imported. (`devIykee/fathom` was evaluated conceptually for the shared-pool model, but `flick_perps` was implemented fresh in this repository.)

## Open-Source Components Disclosed

- **`$PREDICT` pm-AMM (`github.com/Mattdgn/pm-amm` / `@pm-amm/sdk@0.2.0`):** MIT License (`Copyright (c) 2026 MattDgn`). Used directly as our live on-chain prediction market AMM on Solana devnet (`GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`) via `@pm-amm/sdk`. pm-AMM program ID verified on devnet on 2026-12-06: `GV1FMG…N16y` is the address bundled in `@pm-amm/sdk@0.2.0` and its 20k+ accounts match that IDL; the `8V872c…MZNj` ID in the pm-amm GitHub repo is an older, separate deployment and is not used. We verified its Rust math suite (52/52 unit tests passing) against Moallemi & Robinson (2024).
- **Anchor (`anchor-lang`, `anchor-spl`):** Apache-2.0.
- **Solana Web3 / SPL Token / Wallet Adapter:** Apache-2.0 / MIT.
- **Pyth Network (`PriceUpdateV2` / Push Oracle / Hermes API):** Apache-2.0.
- **TheSportsDB:** fixtures, scores, team badges, TV listings and highlight links via its public API (test key). Badges and data belong to TheSportsDB and the clubs.
- **YouTube:** highlight videos are played with YouTube's own embedded player (`youtube.com/embed`, verified embeddable via oEmbed); flick hosts no video.
- **World (`world.xyz`), Polymarket, Panta, Coinbase, and Phoenix (`phoenix.trade`) APIs:** upstream market catalogs, quotes, candles, and mark prices; see [partners.md](partners.md).
- **Neon (`@neondatabase/serverless`):** optional serverless Postgres persistence for `@handles`, `community_approvals`, and `admin_activity` (Apache-2.0; gracefully falls back to 100% on-chain Solana SPL Memo when unset).
- **Next.js, Tailwind CSS, Framer Motion, `@number-flow/react`, Lucide:** MIT / ISC.
- **Satoshi typeface (Indian Type Foundry):** ITF Free Font License (primary typeface across the app and `/admin`). Loaded from the Fontshare API, which the licence permits; the font files are not in this repository.

## Live Solana Devnet Verification Proofs

| Flow | Verified On-Chain Transaction (Devnet) |
| --- | --- |
| `flick_perps` Audit #7–#8 Upgrade (Netting, Vol-Scaled OI, Insurance, Partial Close, TP/SL + `close_trailing_trigger`) | [`34osju...MAHQR7`](https://explorer.solana.com/tx/34osjuqDz7QAsWYThtBE3djSHNnWbreoGMwoyFAXQpKBpmry8hhdtCD834MjAVm5ZuFPW6dUhJ1UTbgeNJMAHQR7?cluster=devnet) |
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

- None in the core trading loop. Every perp swipe executes a real Solana devnet transaction against `flick_perps`; every prediction buy, early sell, market creation, and claim executes a real Solana devnet transaction against `$PREDICT` pm-AMM. No simulated signatures or confirmations; every toast reflects a real RPC result.
- None in the feed either. Perp sentiment is the on-chain `long_count / (long_count + short_count)`; prediction sentiment is the share of YES holders among wallets holding YES or NO (token accounts by mint); before anyone has flicked the bar is a neutral line labelled "no flicks yet". Sparklines are real 24h Pyth history (or Coinbase hourly closes when Hermes is unavailable). Prediction markets are real on-chain `$PREDICT` pm-AMM pools.

## Known Limitations

See [Security, Threat Model & Audit Log](security.md#remaining-known-limitations-honest-disclosures).

- **Devnet oracle cadence (mitigated):** `flick_perps` requires the sponsored Pyth `PriceUpdateV2` account to be at most 30s old, and devnet only refreshes them every 51–300s. While the app is open, `/api/push-prices` posts a Wormhole-verified Hermes update to those same accounts whenever one is 18s+ old (≈0.00003 SOL for all three feeds). Measured locally on 2026-12-06: 0 of 120 seconds paused, against 40–70% before. Needs `PYTH_API_KEY` and `KEEPER_SECRET_KEY` in the deployment; without them cards fall back to "price paused" between devnet updates.
- **Same-second close and reopen (fixed, live):** a TP/SL order is voided by the position's `opened_at`, which has one-second resolution, so a close and reopen inside one second could inherit the old order. `close_position` and `liquidate` now close the order with the position (LiteSVM-tested; deployed in audit #8, `34osju…MAHQR7`, live binary byte-identical to the build).
- **Keeper liveness:** TP/SL execution while the app is closed, and prediction resolution, depend on `/api/keeper` being called (`.github/workflows/keeper.yml`, every 5 minutes; GitHub may delay scheduled runs).
