# Flick — Build & Integration Spec

Single-page engineering contract for building, wiring, and shipping `flick` (`apps/web` + `packages/sdk` + `programs/`).
For pixel/motion/iOS rules, follow [`docs/ui.md`](ui.md) verbatim.

---

## 1. Live Solana Devnet Addresses

| Component | Address |
| --- | --- |
| `flick_perps` Program ID | `Dx3TxSdKjXDdBHoizKcLd68WipozJJjZmG6rzmVHe4Rn` |
| `flick_resolver` Program ID | `8Vy8RbpiB43MSSsg38ekXz9FH7GnaBjv5TVoMiH9UzDj` |
| `$PREDICT` pm-AMM Program ID | `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y` |
| Unified Devnet Mock USDC Mint | `8Z4XUCWgWRiqVwSERyTa6fjoWo3bTvb7nwm2oDZcNiBj` |
| Dedicated Faucet Mint Authority (`FAUCET_AUTHORITY_SECRET_KEY`) | `734ArKwPVRBfVZn1g513hrKPgagTUepmT6XBg9XWvGRH` |
| Program Upgrade & Pool Admin Authority | `5XWy2uxzbMWnfv9smCbSsVhgZvdVtsp1Yor2NMZzaJ2` |
| Pyth Solana Receiver Program | `rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ` |
| Pyth Push Oracle Program (Canonical Shard-0 PDA Authority) | `pythWSnswVUd12oZpeFP8e9CVaEqJg25g1Vtc2biRsT` |
| Pyth Canonical SOL/USD Account | `7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE` |
| Pyth Canonical BTC/USD Account | `4cSM2e6rvbGQUFiJbqytoVMi5GgghSMr8LwVrT9VPSPo` |
| Pyth Canonical ETH/USD Account | `42amVS4KgzR9rA28tkVYqVXjq9Qa8dcZQMbH5EYFX6XC` |
| Perp Market `0` (`SOL`) PDA | `GaAAm6W88DHQnBF7C3QhhuRaUBmHpG3Fhj2BztHrK3RR` |
| Perp Market `1` (`BTC`) PDA | `7N9gZVjAnyy9CGwv4NFrzNJE6kvTxYJAM7R84gB4XAjY` |
| Perp Market `2` (`ETH`) PDA | `CaLjMMSigUwcA7WwdqYXWhavGMvB2aES73GSjDjU5zMF` |

---

## 2. Frontend Wiring Contract (`apps/web`)

### Routes (no other pages)
- `/` — Renders the 4 states from `docs/ui.md`: Onboarding (first visit), Feed, Size Sheet (bottom sheet), Positions Sheet (bottom sheet).
- `/api/feed` (`GET`) — Returns `{ cards: FeedCard[], predictionMarkets: string[], updatedAt: number }` (`apps/web/src/lib/feed-types.ts`): perp cards with 24h sparkline and 24h base from Pyth history, and live `$PREDICT` pm-AMM markets with reserve-derived `probYes`. Live prices and the `isPaused` gate are not in the feed: the client reads Pyth on-chain every second with `fetchPythPricesOnChain` so the gate runs on its own clock. `predictionMarkets` lists every Flick pm-AMM market (any state) so the client reads prediction holdings without scanning the shared pm-AMM program.
- `/api/faucet` (`POST`, body `{ wallet: string }`) — Requests devnet SOL airdrop (and mock USDC once faucet keypair is set).
- `/api/keeper` (`GET`, `Authorization: Bearer $CRON_SECRET`) — Executes every TP/SL order whose price the on-chain Pyth index has crossed, signed by `KEEPER_SECRET_KEY`; returns `{ scanned, executed: [{ position, outcome }] }`. Call every minute from any scheduler.

### Trade Execution Helpers (`apps/web/src/lib/flick.ts` + `useFlickWallet()`)
- No `"connect wallet"` modal. `WalletProvider` automatically generates & persists an Ed25519 Solana devnet `Keypair` in `localStorage` (`flick_devnet_wallet_v1`) and exposes `useFlickWallet()` (`{ publicKey, solBalance, usdcBalance, isFunding, fundWallet, signAndSend, refreshBalances }`).
- `executePerpSwipe({ wallet, marketId, isLong, collateralUsd, leverage, pythPriceAccount }) => Promise<string>`
  Silently signs & confirms `flick_perps::open_position` (zero popups). Returns devnet tx signature.
- `closePerpPosition({ wallet, marketId, pythPriceAccount }) => Promise<string>`
  Silently signs & confirms `flick_perps::close_position`. Returns devnet tx signature.
- `executePredictionSwipe({ connection, wallet, marketPda, side, stakeUsd, minOutputMicro }) => Promise<string>`
  Silently signs & confirms `$PREDICT` pm-AMM `swap` (`usdcToYes` / `usdcToNo`). Returns devnet tx signature.
- `fundWallet()` (calls `POST /api/faucet` — atomically sends `0.05` devnet SOL + mints `$500` mock USDC to the auto-generated wallet).
- `devnetExplorerTxUrl(signature) => string`


### Trading Hook (`apps/web/src/hooks/use-trader.ts`)

Every action shows pending / confirmed (explorer link, 3s) / failed (tap to retry) toasts; a funds error shows the out-of-funds toast instead.

- `trade(card, "left" | "right", sizeUsd, leverage)` — perp via `executePerpSwipe`; prediction via `quoteMinOutputMicro` (accrued-curve quote, 1% slippage) then `executePredictionSwipe`.
- `close(position)` / `claim(position)` — via `closePerpPosition` / `claimPredictionWinnings`.
- `decrease(position, pct)` — `buildDecreasePositionIx` (upgraded program).
- `setTriggers(position, takeProfitUsd, stopLossUsd)` — `buildSetTriggersIx`, or `buildCancelTriggersIx` when both are 0 (upgraded program).
- `executeTrigger(marketId, symbol, kind)` — `buildExecuteTriggerIx` with the wallet as keeper; the feed calls it when the live index crosses the wallet's own order.

### Math Helpers (`@flick/sdk`)
- `computeLiquidationPriceUsd(entryPriceUsd, leverage, isLong)` — Size Sheet liquidation line for perp cards.
- `estimatePredictionMaxPayoutUsd(stakeUsd, side, probYes)` — Size Sheet max payout line for prediction cards (net of 2% pm-AMM fee).
- `computeUnrealizedPnl1e6(sizeNotional1e6, entryPrice1e6, currentPrice1e6, isLong)` — Positions Sheet live PnL.
- `SIZE_CHIPS_USD = [5, 10, 25, 50]`, `LEVERAGE_CHIPS = [2, 5, 10]`.

---

## 3. Core Loop & State Machine

1. **Onboarding (first visit only):**
   - Wallet is auto-generated silently on mount (`useFlickWallet()`).
   - If `usdcBalance <= 0` → show single `"get devnet funds"` button calling `fundWallet()`, then enter feed.
   - First card shows 3-step gesture overlay (right = long/yes, left = short/no, up = skip); dismiss permanently on first real swipe.
2. **Swipe commit (non-blocking, zero popups):**
   - On projected commit (`projectedX > 35%` screen width):
     - If `card.isPaused === true` → block swipe (price paused).
     - If `usdcBalance < selectedSize` → show toast `"not enough devnet funds"` with `"get funds"` button calling `fundWallet()`.
     - Otherwise advance feed immediately, show pending toast (`"longing SOL · $10 · 5x"` or `"betting yes · $10"`), fire `executePerpSwipe` or `executePredictionSwipe` silently.
     - On confirm → green toast + `"view tx"` link (`devnetExplorerTxUrl(sig)`), auto-dismiss after 3s, increment positions badge.
     - On error → red toast `"trade failed. tap to retry."`.
3. **Swipe up:** Skip card, no tx, advance to next preloaded card.
4. **Long press (400ms) or tap `$10 · 5x` pill:** Open Size Sheet (40% height, feed scales to `0.94` + `24px` top radius + 40% dim).
5. **Top bar positions icon:** Open Positions Sheet (70% height) listing open `flick_perps` positions (`"close"`) and `$PREDICT` pm-AMM outcome holdings (`"pending"` / `"claim"`).

---

## 4. Non-Negotiable Acceptance Checklist

- [ ] `cargo test --manifest-path programs/Cargo.toml` passes (15/15)
- [ ] `pnpm --filter @flick/sdk test` passes (5/5)
- [ ] `pnpm --filter @flick/web typecheck && pnpm --filter @flick/web build` passes with 0 errors
- [ ] Perp E2E: tap `get devnet funds` (auto-wallet) → swipe SOL → real devnet tx → appears in Positions Sheet → tap `close` → settled
- [ ] Prediction E2E: swipe prediction card → real `$PREDICT` pm-AMM devnet tx → resolve → claim
- [ ] Price paused state blocks swipes when Pyth `age > 30s`, `age < -5s`, or `conf / price > 1%`
- [ ] Passes `docs/ui.md` greyscale test, iOS Safari + standalone PWA checks (`100dvh`, safe-area insets, no text selection/callout on long press), and 60fps card exit
- [ ] Fresh clone follows `docs/demo.md` without errors
