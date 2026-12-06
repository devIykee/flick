# Hackathon Disclosures & Provenance

## Built During the Hackathon (Dec 6–8, 2026)

- **`programs/flick_perps`:** Built from scratch during the hackathon — shared-pool perpetual futures engine, checked fixed-point math (`u128`/`i128`), Ackerer et al. funding accrual, LVR per-market OI caps, Pyth `PriceUpdateV2` 30s/1% gate, and permissionless liquidation.
- **`programs/flick_resolver`:** Built from scratch during the hackathon — permissionless Pyth oracle CPI adapter resolving `$PREDICT` pm-AMM markets at expiry.
- **`packages/sdk` (`@flick/sdk`):** Built from scratch during the hackathon — unified TypeScript client wrapping `flick_perps`, `@pm-amm/sdk`, `flick_resolver`, and Pyth Hermes streaming.
- **`apps/web`:** Built from scratch during the hackathon. Current state: design tokens, iOS web polish, PWA manifest, top bar, card stack with live on-chain Pyth prices, live pm-AMM probabilities, sparklines, sentiment bar, "price paused", skeleton, `/api/feed`, swipe physics (projected commit, velocity-driven springs, tint and stamps, skip, desktop buttons and arrow keys, reduced motion), size and positions sheets (positions shows the empty state until on-chain reads land). Not built yet in the UI: onboarding (funding the embedded wallet), tutorial, trading toasts and positions rows. The embedded wallet and the SOL + USDC faucet exist on `main` (`WalletProvider.tsx`, `/api/faucet`) but are not wired into the screens yet.
- **`docs/`:** Complete architecture, mathematical design notes, program reference, SDK docs, UI spec, security analysis, and demo guide.

## Pre-Existing Code

- None imported. (`devIykee/fathom` was evaluated conceptually for the shared-pool model, but `flick_perps` was implemented fresh in this repository.)

## Open-Source Components Disclosed

- **`$PREDICT` pm-AMM (`github.com/Mattdgn/pm-amm` / `@pm-amm/sdk@0.2.0`):** MIT License (`Copyright (c) 2026 MattDgn`). Used directly as our live on-chain prediction market AMM on Solana devnet (`GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`) via `@pm-amm/sdk`. pm-AMM program ID verified on devnet on 2026-12-06: `GV1FMG…N16y` is the address bundled in `@pm-amm/sdk@0.2.0` and its 20k+ accounts match that IDL; the `8V872c…MZNj` ID in the pm-amm GitHub repo is an older, separate deployment and is not used. We verified its Rust math suite (52/52 unit tests passing) against Moallemi & Robinson (2024).
- **Anchor (`anchor-lang`, `anchor-spl`):** Apache-2.0.
- **Solana Web3 / SPL Token / Wallet Adapter:** Apache-2.0 / MIT.
- **Pyth Network (`PriceUpdateV2` / Hermes API):** Apache-2.0.
- **Next.js, Tailwind CSS, Framer Motion, `@number-flow/react`, Lucide:** MIT / ISC.
- **Satoshi typeface (Indian Type Foundry):** ITF Free Font License. Loaded from the Fontshare API, which the licence permits; the font files are not in this repository because the licence bans redistributing them through a public repo.

## Mocks

- None in the core trading loop. Every perp swipe executes a real Solana devnet transaction against `flick_perps`; every prediction swipe executes a real Solana devnet swap against `$PREDICT` pm-AMM.
- Mocked in the feed (tagged `// MOCK` in `apps/web/src/app/api/feed/route.ts`): sentiment on every card, and the shape of prediction sparklines. Everything else on a card is real: on-chain Pyth prices, Hermes 24h history, pm-AMM market names, expiries and reserve-derived probabilities.

## Known Limitations

- Programs are unaudited and deployed on Solana devnet with mock USDC.
- `flick_perps` allows one active position per `(market, trader)` PDA.
- `flick_resolver` settles against the live Pyth price when `resolve_with_pyth` is called at or after `expiry_ts` (no historical VAA timestamp pinning yet).
