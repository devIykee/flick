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

### Routes

- `/` — the app: Apple Welcome onboarding (first visit), feed with Liquid Glass top bar (`+` Create Market, Balance → Wallet, Positions count — with Leaderboard & Settings in Positions' bottom-right bar) and unified thumb-zone Action Dock (`Short · Skip · Long` / `No · Skip · Yes`), plus sheets (`CreateMarketSheet`, `SizeSheet`, `PositionsSheet`, `MarketSheet`, `PredictionSheet`, `TraderSheet`, `LeaderboardSheet`). Supports deep-linked Call Receipts (`/?card=<id>&title=...&side=...&ref=...`) with dynamic OpenGraph metadata. See `docs/ui.md`.
- `/admin` — Medium-inspired editorial operator studio (not linked from the app, `noindex`), locked by `ADMIN_SECRET`, with live fee/revenue telemetry, unified searchable control over every market, and the **Community Markets Review Queue** (on-chain SPL Memo **Approve / Hide**).
- `/api/feed` (`GET`, optional `?include=<marketPda>`) — `{ cards: FeedCard[], predictionMarkets: string[], updatedAt }` (`apps/web/src/lib/feed-types.ts`). Perp cards carry 24h history and on-chain `stats`; prediction cards carry `probYes`, strike, liquidity and holders, sports cards an `event`, mirrored cards `external` + cross-venue `venues`/`gap`, and approved user-created community cards `creator`/`community`. Passing `?include=<pda>` also renders a pending (unreviewed) community market for direct share links while blocking explicitly hidden ones.
- `/api/propose-terms` (`GET`, `?symbol=...&expiryTs=...&strikeUsd=...`) — public read-only Black-Scholes `Φ(d₂)` preview for Mode A user-created Pyth price markets.
- `/api/stats` (`GET`) — verifiable on-chain `$PREDICT` pm-AMM and `flick_perps` traction metrics (markets, liquidity, holders, creators, observed market txs, perp TVL/fees/OI), 60 s cache.
- `/api/handles` (`GET`, optional `?refresh=1`) — global first-come-first-served on-chain `@username` registry (`{ byWallet, byHandle, updatedAt }`) reconstructed from signer-verified SPL Memo v1 transactions referencing `HANDLES_INDEX_KEY`, 30 s cache + in-flight deduplication.
- `/api/market` (`GET`, `?id=0|1|2` or `?pm=<pda>`) — live on-chain holders with PnL, decoded recent trades, and 100% on-chain SPL Memo takes (`MarketTake[]`) with 10 s cache + in-flight deduplication.
- `/api/trader` (`GET`, `?wallet=<pubkey>`) — in-app trader open book (all open perps & predictions, winners and losers), open ROI, average leverage, and Bayesian-shrunk Brier score (`m = 3`), 20 s bounded cache + in-flight dedup.
- `/api/leaderboard` (`GET`) — skill-first Forecasters (Bayesian-shrunk Brier) and Perp Traders (leverage-adjusted open ROI), 45 s cache + in-flight dedup.
- `/api/og` (`GET`) — Edge `ImageResponse` rendering dynamic `1200×630` Call Receipt PNG cards for shared deep links.
- `/api/candles` (`GET`), `/api/history` (`GET`) — Coinbase spot candles (7 assets, 5m–1d) and Polymarket CLOB YES-price history.
- `/api/spot` (`GET`) — latest Hermes price for the seven listed assets (2 s cache).
- `/api/phoenix` (`GET`) — Phoenix mainnet mark price for SOL / BTC / ETH (3 s cache).
- `/api/push-prices` (`POST`, no auth) — refreshes the on-chain Pyth accounts when stale; no-op when fresh, rate-limited otherwise.
- `/api/faucet` (`POST`, body `{ wallet }`) — 0.10 devnet SOL (covers market creation rent + trading fees) + $500 mock USDC for a new wallet.
- `/api/keeper` (`GET`, `Authorization: Bearer $CRON_SECRET`) — executes crossed TP/SL orders (refreshing stale Pyth first), resolves expired Pyth markets (max 5 per run), finished sports markets, and mirrored markets, then creates new markets and ensures creator fee accounts. Called every 5 minutes by `.github/workflows/keeper.yml`.
- `/api/admin/status` (`GET`), `/api/admin/action` (`POST`, including `approve-market` and `resolve-keeper-market`) — `Authorization: Bearer $ADMIN_SECRET`; see `docs/architecture.md`.

### Trade Execution Helpers (`apps/web/src/lib/flick.ts` + `apps/web/src/lib/create-market-client.ts` + `useFlickWallet()`)
- No `"connect wallet"` modal. `WalletProvider` automatically generates & persists an Ed25519 Solana devnet `Keypair` in `localStorage` (`flick_devnet_wallet_v1`) and exposes `useFlickWallet()` (`{ publicKey, solBalance, usdcBalance, balancesLoaded, isFunding, fundWallet, signAndSend, refreshBalances }`). A passkey can replace it with a wallet derived from the passkey (`lib/passkey.ts`).
- `executePerpSwipe({ wallet, marketId, isLong, collateralUsd, leverage, pythPriceAccount }) => Promise<string>`
  Silently signs & confirms `flick_perps::open_position` (zero popups). Returns devnet tx signature.
- `closePerpPosition({ wallet, marketId, pythPriceAccount }) => Promise<string>`
  Silently signs & confirms `flick_perps::close_position`. Returns devnet tx signature.
- `executePredictionSwipe({ connection, wallet, marketPda, side, stakeUsd, minOutputMicro }) => Promise<string>`
  Silently signs & confirms `$PREDICT` pm-AMM `swap` (`usdcToYes` / `usdcToNo`). Returns devnet tx signature.
- `createUserPythMarket(...)` / `createUserCustomMarket(...)` / `resolveCreatorMarket(...)` (`apps/web/src/lib/create-market-client.ts`) — browser-safe user market creation (Mode A trustless Pyth & Mode B custom question with 1% creator fees) and creator settlement.
- `fundWallet()` (calls `POST /api/faucet` — atomically sends `0.10` devnet SOL + mints `$500` mock USDC to the auto-generated wallet).
- `devnetExplorerTxUrl(signature) => string`


### Trading Hook (`apps/web/src/hooks/use-trader.ts`)

Every action shows floating Dynamic Island-style glass pill toasts: pending (spinner) / confirmed (green check, post-swipe crowd contrast label, `view tx` pill, 3s) / failed (red alert, tap to retry); a funds error shows the out-of-funds toast instead.

- `trade(card, "left" | "right", sizeUsd, leverage)` — perp via `executePerpSwipe`; prediction via `quoteMinOutputMicro` (accrued-curve quote less the user's slippage setting, default 1%) then `executePredictionSwipe`. Every transaction gets the user's priority fee (settings → transaction speed).
- `close(position)` / `claim(position)` — via `closePerpPosition` / `claimPredictionWinnings`.
- `decrease(position, pct)` — `buildDecreasePositionIx` (upgraded program).
- `setTriggers(position, takeProfitUsd, stopLossUsd)` — `buildSetTriggersIx`, or `buildCancelTriggersIx` when both are 0 (upgraded program).
- `executeTrigger(marketId, symbol, kind)` — `buildExecuteTriggerIx` with the wallet as keeper; the feed calls it when the live index crosses the wallet's own order.

### Math & Social Helpers (`@flick/sdk` + `apps/web/src/lib/social.ts`)
- `computeLiquidationPriceUsd(entryPriceUsd, leverage, isLong, maintenanceMarginBps)` — liquidation prices in the size sheet and positions rows.
- `estimatePredictionMaxPayoutUsd(stakeUsd, side, probYes)` — payout estimate net of the 2% pm-AMM fee (the size sheet computes shares directly in `lib/trade-details.ts`).
- `computeUnrealizedPnl1e6(sizeNotional1e6, entryPrice1e6, currentPrice1e6, isLong)` — Positions Sheet live PnL.
- `buildTakeIx` / `parseTakeMemo` / `shrunkBrierScore` / `buildShareUrl` / `crowdContrastLabel` (`apps/web/src/lib/social.ts`) — on-chain SPL Memo takes, Bayesian Brier calibration, Call Receipt deep links, and post-swipe crowd contrast.
- `SIZE_CHIPS_USD = [5, 10, 25, 50]`, `LEVERAGE_CHIPS = [2, 5, 10]`.

---

## 3. Core Loop & State Machine

1. **Browse first & wallet setup:**
   - The feed opens immediately for everyone (SWR edge-cached `/api/feed` + `localStorage` saved feed); no welcome gate blocks browsing.
   - An embedded devnet wallet is auto-generated silently (`useFlickWallet()`). When someone confirms their first trade without a funded/configured wallet, setup offers `"Continue with Passkey"` (WebAuthn PRF + automatic `0.10 SOL` & `$500` mock USDC), `"Sign In with Existing Passkey"`, `"Continue without passkey"`, or `"Not Now, Keep Browsing"`.
   - First card shows 3-step gesture overlay (right = long/yes, left = short/no, up = skip); dismiss permanently on first real swipe or Action Dock tap.
2. **Swipe or Action Dock commit (Confirm Gate + Instant Mode):**
   - Commit via projected swipe (`projectedX > 35%` screen width), tapping the thumb-zone Action Dock (`Short · Skip · Long` / `No · Skip · Yes`), or keyboard arrows:
     - If `card.isPaused === true` → block horizontal trade (price paused).
     - By default (`Settings → Trading → trade confirmation → confirm`), the card springs back and `ConfirmSheet` shows side, size, payout/liquidation, and an optional 140-character on-chain take (attached as a signer-only SPL Memo v2 instruction in the trade tx). In **instant** mode, swipes/buttons execute immediately.
     - If `usdcBalance < selectedSize` → show toast `"not enough devnet funds"` with `"get funds"` pill calling `fundWallet()`.
     - On confirm → fly card out, show pending glass pill toast (`"longing SOL · $10 · 5x"` or `"betting yes · $10"`), execute silently.
     - On landed → green check pill toast + crowd contrast (`"· faded 68% short"` / `"· with 72% crowd"`) + `"view tx"` pill (`devnetExplorerTxUrl(sig)`), auto-dismiss after 3 s, update positions count.
     - On error → red alert pill toast `"trade failed. tap to retry."`.
3. **Skip:** Swipe up, tap `Skip` in the Action Dock, press ↑/↓, or trackpad scroll — no tx, advance to next preloaded card.
4. **Create Market (`CreateMarketSheet`, 86% height):** Tap the circular **`+`** Liquid Glass button in `TopBar` to launch a `$PREDICT` pm-AMM market in **Price Target** mode (trustless Pyth via `flick_resolver::create_pyth_market` + `/api/propose-terms` preview, instant public feed) or **Custom Question** mode (`5_000_000_000+` namespace, 1% creator fee via `creator_usdc`, immediate direct share link + `/admin` SPL Memo eligibility review).
5. **Size & Leverage (`SizeSheet`, 78% height):** Tap the `$10 · 5x ⌄` pill on the card (or long-press 400 ms) for Apple sliding segmented pickers, 2-up Key Impact cards, and inset grouped details (also accepts Mirror / Fade context from `TraderSheet` and `TakesTab`).
6. **Market Detail, Holders & On-Chain Takes (`MarketSheet` / `PredictionSheet`, 90% height):** Tap the card body (signified by quiet `›` in the header) for smooth area line charts (optional candles toggle on perps), **Overview** (2×2 key metrics, settlement terms, creator `Resolve YES/NO` on expired Mode B markets), **Takes** (100% on-chain SPL Memo v1/v2 theses), and **Holders** (live PnL + recent decoded activity; tapping any wallet opens `TraderSheet`).
7. **Top Bar Liquid Glass Navigation:** **`+`** opens `CreateMarketSheet`; live `$USDC` pill opens **Wallet** directly (Apple Titanium balance card, QR, passkey, Solflare export, activity); **Positions** pill opens **Positions** (Portfolio Summary, inset rows with perp partial close / TP-SL, prediction early **Sell** back to pm-AMM & **Claim**, and Share Call Receipt), with **Settings** and **Leaders** (Leaderboard: Forecasters by Bayesian Brier, Perp Traders by leverage-adjusted ROI) in its bottom-right bar.

---

## 4. Non-Negotiable Acceptance Checklist

- [ ] `cargo test --manifest-path programs/Cargo.toml` passes (26 tests)
- [ ] `pnpm --filter @flick/sdk test` passes (5 tests)
- [ ] `pnpm --filter @flick/program-tests test` passes (10 LiteSVM tests on the built `.so`)
- [ ] `pnpm --filter @flick/web typecheck && pnpm --filter @flick/web build` passes with 0 errors
- [ ] Perp E2E: tap `get devnet funds` (auto-wallet) → swipe SOL → real devnet tx → appears in Positions Sheet → tap `close` → settled
- [ ] Prediction E2E: swipe prediction card → real `$PREDICT` pm-AMM devnet tx → resolve → claim
- [ ] Price paused state blocks swipes when Pyth `age > 30s`, `age < -5s`, or `conf / price > 1%`
- [ ] Passes `docs/ui.md` greyscale test, iOS Safari + standalone PWA checks (`100dvh`, safe-area insets, no text selection/callout on long press), and 60fps card exit
- [ ] Fresh clone follows `docs/demo.md` without errors
