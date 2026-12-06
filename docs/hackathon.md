# Hackathon Disclosures & Provenance

## Built During the Hackathon (Dec 6–8, 2026)

- **`programs/flick_perps`:** Built from scratch during the hackathon — shared-pool perpetual futures engine, checked fixed-point math (`u128`/`i128`), Ackerer et al. funding accrual, LVR per-market OI caps, Pyth `PriceUpdateV2` 30s/1% gate, and permissionless liquidation.
- **`programs/flick_resolver`:** Built from scratch during the hackathon — permissionless Pyth oracle CPI adapter resolving `$PREDICT` pm-AMM markets at expiry.
- **`packages/sdk` (`@flick/sdk`):** Built from scratch during the hackathon — unified TypeScript client wrapping `flick_perps`, `@pm-amm/sdk`, `flick_resolver`, and Pyth Hermes streaming.
- **`apps/web`:** Built from scratch during the hackathon. Current state: Next.js scaffold with the `docs/ui.md` design tokens (Tailwind defaults removed), iOS web polish, PWA manifest and icons, and the top bar. Not built yet: feed, gestures, sheets, wallet, onboarding, `/api/feed`, `/api/faucet`, trading.
- **`docs/`:** Complete architecture, mathematical design notes, program reference, SDK docs, UI spec, security analysis, and demo guide.

## Pre-Existing Code

- None imported. (`devIykee/fathom` was evaluated conceptually for the shared-pool model, but `flick_perps` was implemented fresh in this repository.)

## Open-Source Components Disclosed

- **`$PREDICT` pm-AMM (`github.com/Mattdgn/pm-amm` / `@pm-amm/sdk@0.2.0`):** MIT License (`Copyright (c) 2026 MattDgn`). Used directly as our live on-chain prediction market AMM on Solana devnet (`GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`) via `@pm-amm/sdk`. Program ID verified on devnet on 2026-12-06: `GV1FMG…N16y` is the address bundled in `@pm-amm/sdk@0.2.0`, and its 20k+ program accounts all match that IDL, with most markets collateralised in our mock USDC mint. The `8V872c…MZNj` ID listed in the pm-amm GitHub repo is also live but is an older, separate deployment (69 accounts, other collateral mints) and is not used. We verified its Rust math suite (52/52 unit tests passing) against Moallemi & Robinson (2024).
- **Anchor (`anchor-lang`, `anchor-spl`):** Apache-2.0.
- **Solana Web3 / SPL Token / Wallet Adapter:** Apache-2.0 / MIT.
- **Pyth Network (`PriceUpdateV2` / Hermes API):** Apache-2.0.
- **Next.js, Tailwind CSS, Framer Motion, `@number-flow/react`, Lucide:** MIT / ISC.

## Mocks

- None in the core trading loop. The trading loop is not wired in `apps/web` yet; when it is, every perp swipe will execute a real Solana devnet transaction against `flick_perps` and every prediction swipe a real devnet swap against `$PREDICT` pm-AMM. No simulated signatures or confirmations.
- Any temporary UI fallback (e.g., seeded initial sentiment before on-chain trades accumulate) is explicitly tagged `// MOCK` in source code.

## Known Limitations

- Programs are unaudited and deployed on Solana devnet with mock USDC.
- `flick_perps` allows one active position per `(market, trader)` PDA.
- `flick_resolver` settles against the live Pyth price when `resolve_with_pyth` is called at or after `expiry_ts` (no historical VAA timestamp pinning yet).
