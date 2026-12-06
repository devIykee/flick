# Architecture

`flick` is a single-loop mobile-first trading app on Solana: one card, one call, one flick.
Perpetuals execute against `flick_perps` (a shared-pool Anchor program); predictions execute directly against the live `$PREDICT` pm-AMM (`GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`) with permissionless Pyth resolution via `flick_resolver`.

## System Diagram

```mermaid
flowchart TB
  subgraph Client["apps/web (Next.js PWA, 390x844)"]
    UI["Swipe Feed & Sheets"]
    WA["Solana Wallet Adapter\n(Phantom / Solflare / Backpack)"]
  end

  subgraph SDK["packages/sdk (@flick/sdk)"]
    FC["FlickClient"]
    PM["@pm-amm/sdk"]
    PYTH_S["Pyth Hermes Stream\n(<=30s, <=1% conf gate)"]
  end

  subgraph API["apps/web/app/api (Stateless Next.js Routes)"]
    FAUCET["/api/faucet\n(devnet SOL + mock USDC)"]
    FEED["/api/feed\n(curated 6-10 cards + 24h sparklines)"]
  end

  subgraph RPC["Helius Devnet RPC"]
    SOL["Solana Devnet"]
  end

  subgraph OnChain["On-Chain Programs"]
    PERP["flick_perps\n(Shared Pool, OI Cap, Ackerer Funding)"]
    PMAMM["$PREDICT pm-AMM\nGV1FMG...N16y"]
    RESOLVER["flick_resolver\n(Permissionless Pyth CPI Resolver)"]
    PYTH_OC["Pyth Solana Receiver\nrec5EK...5LtFJ"]
  end

  UI --> FC
  UI --> WA
  UI --> FAUCET
  UI --> FEED
  FC --> PM
  FC --> PYTH_S
  FC --> SOL
  WA --> SOL
  SOL --> PERP
  SOL --> PMAMM
  SOL --> RESOLVER
  PERP -.reads PriceUpdateV2.-> PYTH_OC
  RESOLVER -.reads PriceUpdateV2.-> PYTH_OC
  RESOLVER -.CPI resolve_market.-> PMAMM
```

## Components

> Build status (`apps/web`): scaffold only. `/api/feed` and `/api/faucet` are specified below but not built yet; this section is updated in the same commit that adds each route.

- **`apps/web` (Next.js PWA):** Mobile-first vertical card feed designed for `390x844` iOS Safari / standalone PWA and desktop fallback. Renders exactly four surfaces (Onboarding, Feed, Size Sheet, Positions Sheet), subscribes to live Pyth prices via `@flick/sdk`, and dispatches single-signature trades without blocking the feed.
- **`packages/sdk` (`@flick/sdk`):** Shared TypeScript client exposing typed builders and readers for `flick_perps`, `@pm-amm/sdk`, `flick_resolver`, Pyth Hermes streaming with staleness/confidence gating, liquidation price calculation, and prediction max-payout estimation.
- **`programs/flick_perps`:** Minimal shared-pool perpetual futures Anchor program. Holds mock USDC in a single vault PDA, enforces 1x–10x leverage, per-market LVR OI caps (% of TVL), Ackerer et al. funding, Pyth 30s/1% oracle checks, and permissionless liquidations.
- **`$PREDICT` pm-AMM (`GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`):** Open-source MIT implementation of Paradigm's dynamic pm-AMM (`L_t = L_0 * sqrt(T - t)`). Handles binary YES/NO swaps, liquidity decay, solvency checks, and post-resolution claims.
- **`programs/flick_resolver`:** Thin permissionless Anchor adapter acting as `authority` for Flick's `$PREDICT` pm-AMM markets. After `expiry_ts`, anyone can call `resolve_with_pyth`, which validates a Pyth `PriceUpdateV2` account and CPIs into `pm_amm::resolve_market`.
- **Pyth & Helius RPC:** Pyth Hermes streams live sub-second prices to the UI and posts pull updates to `PriceUpdateV2` on devnet; Helius Developer RPC handles all client and API reads/writes.

## Data Flow: One Perp Swipe

1. User drags a perp card (e.g. `SOL`) past the projected 35% commit threshold (right = long, left = short).
2. `apps/web` immediately advances to the next preloaded card and shows a non-blocking pending toast (`"longing SOL · $10 · 5x"`).
3. `@flick/sdk` verifies the latest Pyth feed is fresh (`<= 30s`) and tight (`conf / price <= 1%`), builds the `flick_perps::open_position` transaction (plus Pyth price update if needed), and requests a single signature from Solana Wallet Adapter.
4. Helius RPC submits the transaction to Solana devnet.
5. `flick_perps::open_position` validates `PriceUpdateV2`, accrues Ackerer funding, checks the LVR OI cap, deducts the opening fee (rounded up), transfers USDC collateral to the pool vault, and initializes the `Position` PDA.
6. On confirmation, the toast turns green (`"longed SOL · $10 · 5x"` + devnet Explorer link) and the Positions Sheet badge increments.

## Data Flow: One Prediction Swipe

1. User drags a prediction card (e.g. `"will SOL be above $X by friday 4pm UTC?"`) right (`YES`) or left (`NO`).
2. `apps/web` advances the feed and shows a pending toast (`"betting yes · $10"`).
3. `@flick/sdk` quotes `minOutput` using `@pm-amm/sdk/math` with slippage protection and builds `pm_amm::swap` (`UsdcToYes` or `UsdcToNo`) via `@pm-amm/sdk`.
4. Wallet signs once; Helius RPC submits to `$PREDICT` pm-AMM (`GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`).
5. The pm-AMM executes the dynamic-curve swap, collects the 2% USDC-leg fee, verifies vault solvency, and mints/transfers outcome tokens to the user's ATA.
6. At expiry `T`, any caller triggers `flick_resolver::resolve_with_pyth`, which checks Pyth (`price >= strike_price`) and CPIs into `pm_amm::resolve_market`. Winners tap `"claim"` in the Positions Sheet to invoke `pm_amm::claim_winnings` (1 winning token = 1 USDC).
