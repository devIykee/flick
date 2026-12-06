# Changelog

- **2026-12-06:** `apps/web` feed: card stack (next 2 preloaded at 0.95), live Pyth prices with the SDK 30s/1% gate and "price paused", rolling numbers with 300ms tint, 24h sparklines from Pyth history, sentiment bar, size line, skeleton. Added `/api/feed` and `/api/prices` (server-side Pyth API key). Switched the type to Satoshi.
- **2026-12-06:** `@flick/sdk` now bundles for the browser (precomputed Anchor discriminators, explicit `buffer` import) and sends a Pyth API key to Hermes (`fetchPythRawPrices`, `evaluatePythRawPrice`; `fetchPythPrices` takes an options object).
- **2026-12-06:** Scaffolded `apps/web` (Next.js 16, strict TS, Tailwind 4) with `docs/ui.md` tokens only, iOS web polish, PWA manifest and icons. Added root `build`/`typecheck`/`dev` scripts. Verified the pm-AMM program ID on devnet (`GV1FMG…N16y` confirmed).
- **2026-12-06:** Added `@flick/sdk` (`packages/sdk`) wrapping `flick_perps`, `$PREDICT` pm-AMM (`@pm-amm/sdk`), `flick_resolver`, Pyth Hermes 30s/1% gate, and fixed-point math with unit tests and `docs/sdk.md`.
- **2026-12-06:** Implemented `programs/flick_perps` (shared-pool perps, Ackerer funding, LVR OI caps, Pyth 30s/1% validation, permissionless liquidation) and `programs/flick_resolver` (permissionless Pyth CPI resolver for `$PREDICT` pm-AMM) with 13 Rust unit tests and full protocol docs.
- **2026-12-06:** Initialized `flick` monorepo (`init flick`) with MIT license and verbatim UI specification in `docs/ui.md`.
