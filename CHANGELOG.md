# Changelog

- **2026-12-06:** `apps/web` feed rebuilt on `main`: spec-only design tokens, iOS polish, PWA icons, Satoshi, card stack (next 2 preloaded at 0.95), live on-chain Pyth prices with "price paused", rolling numbers with 300ms tint, real 24h sparklines and change from Pyth history, live pm-AMM markets with reserve-derived probabilities, sentiment bar, size line, skeleton. Root `build`/`typecheck`/`dev` scripts.
- **2026-12-06:** `@flick/sdk` instruction builders bundle for the browser (precomputed Anchor discriminators, no Node `crypto`).
- **2026-12-06:** Scaffolded `apps/web` Next.js 15 PWA shell (`/api/feed`, `/api/faucet`, Wallet Adapter, `@flick/sdk` trade helpers) and bound devnet program IDs (`Dx3TxS...He4Rn`, `8Vy8Rb...9UzDj`).
- **2026-12-06:** Added `@flick/sdk` (`packages/sdk`) wrapping `flick_perps`, `$PREDICT` pm-AMM (`@pm-amm/sdk`), `flick_resolver`, Pyth Hermes 30s/1% gate, and fixed-point math with unit tests and `docs/sdk.md`.
- **2026-12-06:** Implemented `programs/flick_perps` (shared-pool perps, Ackerer funding, LVR OI caps, Pyth 30s/1% validation, permissionless liquidation) and `programs/flick_resolver` (permissionless Pyth CPI resolver for `$PREDICT` pm-AMM) with 13 Rust unit tests and full protocol docs.
- **2026-12-06:** Initialized `flick` monorepo (`init flick`) with MIT license and verbatim UI specification in `docs/ui.md`.
