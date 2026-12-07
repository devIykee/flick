# flick

Swipe to trade perpetuals and prediction markets on Solana. One card, one call, one flick.

Built for the Solana Foundation **Perps & Prediction Markets** Hackathon (Dec 2026), integrating live `$PREDICT` pm-AMM prediction pools with trustless Pyth oracle resolution and a custom shared-pool perps engine.

## Live Devnet Deployments

- **`flick_perps`:** `Dx3TxSdKjXDdBHoizKcLd68WipozJJjZmG6rzmVHe4Rn`
- **`flick_resolver` (Trustless Pyth CPI Adapter):** `8Vy8RbpiB43MSSsg38ekXz9FH7GnaBjv5TVoMiH9UzDj`
- **`$PREDICT` pm-AMM:** `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`
- **Unified Devnet Mock USDC Mint:** `8Z4XUCWgWRiqVwSERyTa6fjoWo3bTvb7nwm2oDZcNiBj`

> **Pending redeploy:** the program upgrade (position netting, volatility-scaled OI caps, insurance fund, partial close, TP/SL, resolution pinned to expiry) is live on devnet since 2026-12-06. One later fix, closing a TP/SL order together with its position, waits for the upgrade authority ([docs/upgrade.md](docs/upgrade.md)); the web app and SDK work before and after it.

## Quickstart (Under 5 Commands)

```bash
git clone https://github.com/devIykee/flick.git && cd flick
pnpm install && cp .env.example apps/web/.env.local
pnpm --filter @flick/sdk test && cargo test --manifest-path programs/Cargo.toml
pnpm dev
```

## Tech Stack

- **On-chain:** Solana Anchor (`Rust`), checked fixed-point math (`u128`/`i128` + `I80F48`), Pyth Push Oracle canonical shard-0 PDAs, `$PREDICT` pm-AMM (`@pm-amm/sdk@0.2.0`)
- **SDK:** TypeScript (`@flick/sdk`), browser-safe instruction builders, on-chain Pyth readers
- **Web PWA:** Next.js 16, TypeScript, Tailwind CSS v4, Framer Motion, `@number-flow/react`, Lucide, auto-generated embedded devnet wallet (`useFlickWallet`)
- **Infra:** Helius Devnet RPC, Vercel

## Repo Layout

- `apps/web` — Mobile-first iOS PWA (`390x844`), swipe physics, sheets, onboarding, real devnet trading, partial close and TP/SL, `/api/feed`, `/api/faucet`, `/api/keeper`
- `programs/flick_perps` — Shared-pool perpetual futures Anchor program (Ackerer funding, conf-band execution, LVR OI caps, permissionless liquidation)
- `programs/flick_resolver` — Permissionless Pyth oracle CPI adapter for `$PREDICT` pm-AMM markets (0-byte PDA authority, zero human key)
- `packages/sdk` — Shared `@flick/sdk` TypeScript client + live devnet E2E scripts
- `packages/program-tests` — LiteSVM integration tests that run the built `.so` files (plus the binary currently deployed on devnet, for compatibility), and operator scripts: `init-risk-accounts.ts`, `resolve-at-expiry.ts`
- `docs/` — Full technical, mathematical, security, UI (with 41 colour and greyscale screenshots), upgrade and demo documentation

## Documentation

- [Architecture](docs/architecture.md)
- [Build & Integration Spec](docs/build-spec.md)
- [Design Notes & Math](docs/design-notes.md)
- [Anchor Programs Reference](docs/programs.md)
- [Program Upgrade Runbook](docs/upgrade.md)
- [SDK Reference](docs/sdk.md)
- [UI Specification & Screenshots](docs/ui.md)
- [Security, Threat Model & 6-Pass Audit Log](docs/security.md)
- [Hackathon Partners & Data Sources](docs/partners.md)
- [Hackathon Disclosures & Live Devnet Proofs](docs/hackathon.md)
- [Demo Reproduction Guide](docs/demo.md)
- [Changelog](CHANGELOG.md)
