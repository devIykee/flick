# Architecture

`flick` is a single-loop mobile-first trading app on Solana: one card, one call, one flick.
Perpetuals execute against `flick_perps` (a shared-pool Anchor program); predictions execute directly against the live `$PREDICT` pm-AMM (`GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`), with permissionless Pyth resolution via `flick_resolver` for price markets and keeper settlement from the final score for sports markets.

## System Diagram

```mermaid
flowchart TB
  subgraph Client["apps/web (Next.js PWA, 390x844)"]
    UI["Swipe Feed & Sheets"]
    EW["Embedded Devnet Wallet\n(useFlickWallet + FIFO HTTP Queue)"]
  end

  subgraph SDK["packages/sdk (@flick/sdk)"]
    FC["FlickClient"]
    PM["@pm-amm/sdk"]
    PYTH_S["Pyth on-chain reader\n(<=30s, <=1% conf gate)"]
  end

  subgraph API["apps/web/src/app/api (force-dynamic)"]
    FAUCET["/api/faucet\n(0.10 SOL + $500 mock USDC, rate-limited)"]
    FEED["/api/feed\n(SWR inventory + approved community + ?include=)"]
    CREATE["/api/propose-terms, /api/stats\n(Black-Scholes preview + on-chain traction)"]
    SOCIAL["/api/market, /api/trader,\n/api/leaderboard, /api/og"]
    PUSH["/api/push-prices\n(keeps on-chain Pyth fresh)"]
    KEEPER["/api/keeper (every 5 min)\n(TP/SL, resolutions, new markets)"]
    ADMIN["/admin + /api/admin/*\n(community eligibility review)"]
    SPOT["/api/spot, /api/phoenix,\n/api/candles, /api/history"]
  end

  subgraph External["Off-chain data"]
    HERMES["Pyth Hermes"]
    SPORTS["TheSportsDB"]
    WORLD["World / Polymarket / Panta"]
    PHX["Phoenix / Coinbase"]
  end

  subgraph RPC["Helius Devnet RPC"]
    SOL["Solana Devnet"]
  end

  subgraph OnChain["On-Chain Programs (Deployed Devnet)"]
    PERP["flick_perps (Dx3TxS...He4Rn)\n(Shared Pool, Conf-Band, OI Cap, Ackerer Funding)"]
    PMAMM["$PREDICT pm-AMM\nGV1FMG...N16y (incl. User Custom Markets)"]
    RESOLVER["flick_resolver (8Vy8Rb...9UzDj)\n(Trustless 0-byte PDA Pyth CPI Resolver)"]
    MEMO["SPL Memo v2 (MemoSq...fcHr)\n(Skin-in-the-Game Takes + Admin Approvals)"]
    PYTH_OC["Pyth Push Oracle Canonical PDAs\nrec5EK...5LtFJ / pythWS...iRsT"]
  end

  UI --> FC
  UI --> EW
  UI --> FAUCET
  UI --> FEED
  UI --> SOCIAL
  UI --> PUSH
  UI --> SPOT
  FEED --> HERMES
  FEED --> SPORTS
  FEED --> WORLD
  SOCIAL --> SOL
  SPOT --> HERMES
  SPOT --> PHX
  PUSH --> HERMES
  PUSH --> SOL
  KEEPER --> SOL
  KEEPER --> SPORTS
  ADMIN --> SOL
  FC --> PM
  FC --> PYTH_S
  FC --> SOL
  EW --> SOL
  FAUCET --> SOL
  SOL --> PERP
  SOL --> PMAMM
  SOL --> RESOLVER
  SOL --> MEMO
  PERP -.canonical shard-0 PDA.-> PYTH_OC
  RESOLVER -.canonical shard-0 PDA.-> PYTH_OC
  RESOLVER -.CPI init & resolve_market.-> PMAMM
```

## Components

> Build status (`apps/web`): complete. Feed, swipe physics, sheets, onboarding on the embedded wallet, tutorial, faucet, and real devnet trading through `apps/web/src/lib/flick.ts`.

### Trading (`apps/web`)

- A committed left/right swipe calls `useTrader().trade` (`hooks/use-trader.ts`) and returns at once; the feed never waits. Perps: `executePerpSwipe` with the card's `marketId` and `PYTH_PRICE_ACCOUNTS[symbol]`. Predictions: `quoteMinOutputMicro` (`lib/prediction-quote.ts`) prices the swap on the accrued curve (stored reserves scaled by `L_now / L_last_accrual`, 2% fee off the USDC in), minus the user's slippage setting (default 1%), then `executePredictionSwipe`. Verified against a simulated devnet swap: quote 15,921,693 vs executed 15,921,630.
- Positions (`hooks/use-positions.ts`, polled every 10s and after each confirmed tx): perps via `fetchOpenPerpPositions`; predictions via `lib/prediction-positions.ts`, which reads only the markets in `/api/feed`'s `predictionMarkets`. `fetchOpenPredictionPositions` scans all ~10k accounts on the shared pm-AMM program and decoding them blocked the browser main thread for ~1s per poll.
- Partial close and TP/SL go through `useTrader` with SDK builders (`buildDecreasePositionIx`, `buildSetTriggersIx`, `buildCancelTriggersIx`, `buildExecuteTriggerIx`) and `signAndSend`. `hooks/use-trigger-orders.ts` reads the wallet's orders and whether the upgraded program is live (the `Insurance` PDA exists).
- **`GET /api/keeper`** (`Authorization: Bearer $CRON_SECRET`, `maxDuration` 60s): scans every `TriggerOrder` (`getProgramAccounts` by discriminator and size), checks the live on-chain Pyth price, and sends `execute_trigger` for each order hit, signed by `KEEPER_SECRET_KEY`. Then resolves every expired, unresolved `flick_resolver` market: fetches the Hermes update published at the expiry second, posts it through the Pyth receiver and calls `resolve_with_pyth` in one batch. `.github/workflows/keeper.yml` calls it every 5 minutes (repo secret `CRON_SECRET`, optional repo variable `KEEPER_URL`).
- **Server libs:** `lib/keeper-jobs.ts` (execute reached TP/SL, resolve expired markets), `lib/price-push.ts` (`pushPrices(force)`), `lib/market-admin.ts` (Pyth-derived terms, `create_pyth_market` + deposit, mint test USDC), `lib/perp-accounts.ts` (decoders for `Pool`, `Market`, `MarketRisk`, `Insurance`, plus funding and OI-cap math mirroring the program), `lib/admin-auth.ts` (constant-time Bearer check). Routes stay thin.
- **`GET /api/admin/status`, `POST /api/admin/action`** (`Authorization: Bearer $ADMIN_SECRET`, falling back to `CRON_SECRET`): one-pass status for `/admin`, and actions `run-keeper`, `push-prices` (forced), `resolve`, `propose-market`, `create-market`, `add-liquidity`, `fund-keeper`. All sign with the keeper wallet except minting (mock-USDC mint authority). Per-call caps: $10k liquidity, $50k mint.
- **Sports** (`lib/sports.ts`): TheSportsDB fixtures (9 leagues, 12 clubs, marquee first), event lookups, badges, the latest highlights video per team, TV listings. Keeper jobs `ensureSportsMarkets` (one market per run: `initializeMarket` with the keeper as authority, market id `7_000_000_000 + idEvent`, trading until kickoff, opening price = home-win prior 45% football / 58% NBA, $100 liquidity) and `resolveSportsMarkets` (YES if the home side won, NO otherwise, once the score is final). `/api/feed` turns keeper-owned markets in that id range into cards with `event` set. Admin action `sports-next`.
- **Other venues** (`lib/venues.ts`): the same question's price on Polymarket (public Gamma search, "Will HOME win on YYYY-MM-DD"), World (`WORLD_API_KEY`, active events) and Panta (`PANTA_API_KEY`, `live-api.panta.market`, seven categories, then the matched market's detail). Matching is token overlap on the question (`overlap()`), so an empty or unrelated name scores 0. `bestGap()` reports a price gap when buying YES on the cheapest venue and NO on the dearest costs at least 3¢ under $1; mid prices ignore spreads and the ~2% fees, so the card calls it a gap, not a profit. Sports cards carry `venues` and `gap`.
- **Panta mirrors** (same module): with `PANTA_API_KEY`, candidates come from every Panta category (`GET /categories/`, then `/markets/?category=…&status=primary`), priced from each market's detail. The pm-AMM id is `8_000_000_000 + fnv1a(panta marketId) % 1e9`, because the 44-character id does not fit beside the question in the 64-byte name. Lookup and settlement find the market again by that hash in Panta's catalog; the winner comes from the resolution summary's `outcome`. Venue quotes use the same catalog.
- **World markets mirrored from Polymarket** (`lib/external-markets.ts`, `ensureMirrorMarkets` / `resolveMirrorMarkets` in `lib/keeper-jobs.ts`): for weather, culture, tech, science, economy, politics, NFL and tennis, the keeper picks the busiest Polymarket event's yes/no market closest to 50% that ends in 2 h–10 d, creates a pm-AMM market with id `9_000_000_000 + polymarket id` at Polymarket's price ($100 liquidity, one per run, an uncovered category first, same 0.08 SOL reserve), and settles it from Polymarket's result once Polymarket closes it (at most 5 per run). The name stores `question · category` (≤ 64 bytes). `/api/feed` turns keeper-owned markets in that id range into cards with `external` (source image, category, link). `MIRROR_MARKETS=off` disables creation; admin action `mirror-next`.
- **Card imagery** (`components/card-backdrop.tsx`, `lib/logos.ts`, `public/logos/`): every feed card has a full-bleed backdrop under a scrim. Perps and price predictions use the asset's real logo on its brand colour; sports use the match highlights (muted loop, faded in over the letterbox-cropped thumbnail once playing); mirrored questions use the source market's image. `.media-card` (globals.css) switches the card to light text in every theme. Logos are bundled: the coin logos come from CoinGecko's API, the venue icons from each venue's own site.
- **Trading view for every card** (`components/feed-card.tsx` `tapHandler`, `components/prediction-sheet.tsx`, `components/market-bits.tsx`): a tap anywhere in the middle of a card opens its trading view. A tap is under 8 px of movement and under 350 ms; anything longer stays a swipe or long press. Perps open `MarketSheet`, predictions `PredictionSheet`. The prediction view's chart depends on the market:
  - price questions: the asset's Coinbase candles with the strike drawn on them;
  - Polymarket mirrors: Polymarket's YES price over the last week (`/api/history`, public CLOB `prices-history`);
  - anything else: bars comparing flick's price with every venue that lists the same question.

  Tabs: holders, read from the YES / NO token accounts; feed, buys and sells decoded from each transaction's token-balance changes; about, the order details. `/api/candles` now serves every listed asset.
- **Selling predictions** (`useTrader().sell`, `quoteSellMinOutputMicro` in `lib/prediction-quote.ts`): before resolution a prediction closes by selling its shares back to the pool with pm-AMM's `yesToUsdc` / `noToUsdc` swap. Selling s YES leaves the pool at (x + s − out, y − out) on the curve, so `out` is found by bisection with the SDK's φ and Φ, then reduced by the 2% fee and the slippage setting to give the program's minimum output. After expiry the row shows "Resolving"; after resolution, winners get **Claim**.
- **Feed serving** (`app/api/feed/route.ts`, `hooks/use-feed.ts`, `components/card-stack.tsx`): the inventory is identical for every visitor, so one build is shared per instance. It is rebuilt in the background when older than 20 s (stale-while-revalidate, never blocking a request once a build exists), and sent with `Cache-Control: public, s-maxage=20, stale-while-revalidate=60` for Vercel's edge. Clients start from the last feed saved in `localStorage` (`flick_feed_cache_v1`, ≤ 6 h old, < 400 KB) and refresh every 30 s; new market ids from a refresh are spliced into the queue after the cards already drawn, three apart. Mirrored cards are capped at 5 per source and category (40 in all), and `ensureMirrorMarkets` skips a source category with 4 live mirrors.
- **Confirmation gate** (`components/confirm-sheet.tsx`, `card-stack.tsx` `onTradeIntent` / `commitRef`, `swipe-card.tsx`): every left/right swipe, arrow key, desktop button, trading-view button and size-sheet trade first opens a short confirm sheet. It shows the side and amount, what the trade can pay or lose (perps: position size and liquidation price; predictions: payout and the stake at risk), and an optional take of up to 140 characters, with cancel / confirm. A swiped card springs back to centre and only flies out once confirmed (`fling(direction, true)`). The take is posted on-chain in the same transaction (`useTrader().trade(…, take)`).
- **Browse first** (`components/app.tsx`, `onboarding.tsx`): the feed opens for everyone with no welcome wall. Wallet setup (passkey, sign in, or continue without a passkey) appears only when someone confirms a trade without a wallet, and has "Not Now, Keep Browsing". The waiting trade's confirmation reopens once a wallet is ready. After "Continue with Passkey" reloads the page, setup reopens so the new wallet is funded.
- **Desktop input** (`components/card-stack.tsx`): ← / → trade, ↑ and ↓ skip, and trackpad two-finger swipes or mouse wheels skip one card per gesture. Vertical deltas accumulate to 60 px, then input locks until 350 ms of quiet, which absorbs trackpad momentum. Sideways scrolling never trades.
- **Keeper rounds** (`lib/keeper-round.ts`): `runKeeperRound` executes TP/SL, settles price, sports and mirrored markets, then creates up to one market of each kind (Polymarket / Panta first, then sports, then rolling), then `ensureCreatorFeeAccounts`. `/api/keeper` (cron) runs it, and `/api/feed` also starts one after responding (`after()`), at most once per instance every 4 minutes, so markets keep flowing while the app is in use without depending on the GitHub schedule.
- **Creator fee accounts** (`ensureCreatorFeeAccounts` in `lib/keeper-jobs.ts`): pm-AMM's `swap` pays half its fee to `creator_usdc`, the USDC token account of the market's authority. For `flick_resolver` markets that authority is a keyless PDA whose token account nobody had created, so every buy failed with `AccountNotInitialized` (3012). The keeper now creates the missing accounts (idempotent, permissionless, about 0.002 SOL each, at most 15 per round). The 4 live markets were fixed on 2026-12-07 and a $5 YES buy then confirmed on devnet.
- **Transactions and balances** (`lib/send-tx.ts`, `components/balance-provider.tsx`): `sendAndConfirm` retries the blockhash read and the send on 429, then polls signature status with backoff (0.5 → 2 s) for 45 s, ignoring failed reads; it never treats an RPC error as a failed trade. `BalanceProvider` reads SOL and USDC in one `getMultipleAccountsInfo` every 15 s and after each trade, and keeps the last good values on an RPC error. Before this, one rate-limited read set the balance to $0 and a slow confirmation was reported as a failed close.
- **Fresh price before a perp transaction** (`ensureFreshPrice` in `hooks/use-trader.ts`): open, close, partial close and TP/SL first check the on-chain Pyth age; above 20 s they call `/api/push-prices` and wait up to 8 s, so the program does not reject the trade as stale. Program errors map to plain toasts (`failureReason`: stale price, confidence, OI cap, paused, pool liquidity, unhealthy remainder, stale trigger).
- **Market view** (`components/market-sheet.tsx`, `components/candle-chart.tsx`, `app/api/candles/route.ts`, `app/api/market/route.ts`, `lib/market-activity.ts`): tapping a perp card's chart (a tap under 8 px and 350 ms; anything longer stays a swipe) opens a 92% sheet laid out like a trading app. At the top are the ticker, max leverage, live Pyth price with the 24h change, total open interest and share. The chart shows the last 80 candles (5m / 15m / 1h / 6h / 1d) or a close line, with a price axis and gridlines, UTC time labels, a live-price tag and a touch readout of OHLC.  Below that are four tabs:
  - **holders:** every open `Position` on the market, from `getProgramAccounts` filtered by the account discriminator and market, with live PnL, a "you" marker, and a private `following` pill; tapping any wallet opens `TraderSheet`.
  - **feed:** the market's last 20 transactions, named from the program's `Instruction:` logs, with side, leverage and size decoded from `open_position` data.
  - **takes:** on-chain takes written as SPL Memos. A take attached to a trade rides in the trade's own transaction as a Memo v2 signed by the trader; that transaction already touches the market. A standalone take uses Memo v1 (`Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo`) carrying the market key read-only, because Memo v2 rejects any account that does not sign ('missing required signature'), which had made every take and take-carrying trade fail. Takes are decoded alongside trades in `lib/market-activity.ts` (zero external DB), gated to active holders, and stamped with live verified position status plus one-tap **Mirror / Fade**.
  - **about:** Pyth price and age, funding, OI, cap, fees, leverage, how it settles, and Phoenix's mark price with a link.

  Short and long at the default size stay pinned at the bottom. `GET /api/market?id=0|1|2` and `GET /api/market?pm=<pda>` serve holders, trades, and takes with a shared 10 s cache. Each transaction is decoded once and cached by signature, and at most 8 new ones are read per call, one at a time, because the public RPC rate-limits batch reads. `/api/candles` serves Coinbase public candles for SOL / BTC / ETH (15 s cache); trades still execute at the Pyth price, and the sheet says so. When Hermes history is unavailable, `/api/feed` uses Coinbase hourly candles for the card sparklines and 24h change.
- **Social APIs & Call Receipts** (`lib/social.ts`, `app/api/trader/route.ts`, `app/api/leaderboard/route.ts`, `app/api/og/route.tsx`, `components/trader-sheet.tsx`, `components/leaderboard-sheet.tsx`):
  - **`GET /api/trader?wallet=<pubkey>`** (20 s cache + inflight dedup): aggregates a wallet's open perps (winners & losers, average leverage, open ROI) and live/settled predictions with Bayesian-shrunk Brier score (`m = 3`) for `TraderSheet`.
  - **`GET /api/leaderboard`** (45 s cache + inflight dedup): ranks Forecasters by Bayesian-shrunk Brier score and Perp Traders by leverage-adjusted open ROI (`LeaderboardSheet`, opened from the Trophy button in `PositionsSheet`).
  - **`GET /api/og`** (Edge `ImageResponse`, `1200×630` PNG): renders dynamic Call Receipt social cards for deep links (`/?card=<id>&title=...&side=...&ref=...`) wired via `generateMetadata` in `app/page.tsx`; `CardStack` pins `?card=` to slot 0 on initial load.
- **Phoenix** (`app/api/phoenix/route.ts`, `hooks/use-phoenix.ts`): mainnet mark price for SOL / BTC / ETH from `perp-api.phoenix.trade`, 3 s server cache, polled every 5 s.
- **Themes** (`lib/themes.ts`, `app/globals.css`): `data-theme` on `<html>` overrides the colour variables; `THEME_BOOT_SCRIPT` in `<head>` applies the saved theme (`flick_settings_v1.theme`) before paint.
- **Passkey wallet** (`lib/passkey.ts`, `hooks/use-passkey.ts`, `lib/wallet-sweep.ts`): WebAuthn PRF output → HKDF-SHA-256 → Ed25519 seed. Adopting a wallet writes it where `WalletProvider` reads (`flick_devnet_wallet_v1`) plus `flick_passkey_v1`, then reloads. Securing sweeps USDC and SOL from the old wallet first.
- **Assets** (`lib/assets.ts`): SOL, BTC, ETH, PYTH, DOGE, XRP, HYPE with Pyth feed ids and strike steps. `GET /api/spot` returns the latest Hermes price for all of them (2 s server cache); `hooks/use-spot-prices.ts` polls it every 4 s for prediction cards.
- **Feed order** (`lib/feed-order.ts`, `components/card-stack.tsx`): a queue of ranked rounds (MMR + novelty + exploration), cards resolved by id at render so numbers stay live, seen state in `localStorage` `flick_seen_v1`.
- **Rolling markets** (`ensureRollingMarkets` in `lib/keeper-jobs.ts`): each keeper run creates the first missing slot (daily 20:00 UTC per asset; next 4-hour boundary for SOL/BTC/ETH) if the keeper holds 0.08 SOL, minting test USDC when it runs low. `ROLLING_MARKETS=off` disables it.
- **Settings** (`components/settings-provider.tsx`, `localStorage` `flick_settings_v1`): speed adds `SetComputeUnitPrice` (0 / 10k / 100k micro-lamports per CU) to every trade in `useTrader` by wrapping `signAndSend`, unless the transaction already sets a price; slippage feeds `quoteMinOutputMicro`; haptics gates the commit vibration.
- **`POST /api/push-prices`** (no auth, `maxDuration` 60s): reads the age of the three sponsored `PriceUpdateV2` accounts; if any is older than 15s and this instance has not pushed in the last 10s, it fetches the latest Hermes update for SOL/BTC/ETH and posts it to those same accounts with `PythSolanaReceiver.addUpdatePriceFeed(…, shard 0)`, paid by `KEEPER_SECRET_KEY`. `hooks/use-oracle-refresh.ts` calls it from the feed, while the page is visible, when any live price is 18s+ old, at most every 12s. The program reads the same canonical accounts, so a pushed price is one it accepts.
- `lib/buffer-polyfill.ts` adds `buffer` v6's BigInt methods to the `Buffer` Turbopack injects: Next's bundled copy lacks `writeBigUInt64LE`, which `buildOpenPositionIx` calls, so every perp swipe threw before sending.

### Data sources (`apps/web`)

- **Live perp prices:** the browser calls `fetchPythPricesOnChain` (`@flick/sdk`) every second against `NEXT_PUBLIC_SOLANA_RPC_URL`. It reads Pyth's sponsored `PriceUpdateV2` accounts, the same accounts `flick_perps` checks, so "price paused" means the program would reject the trade. Devnet alone updates these accounts only every 51–300s; `/api/push-prices` keeps them under 30s while the app is open.
- **`GET /api/feed`** → `{ cards: FeedCard[], predictionMarkets: string[], updatedAt }` (types in `apps/web/src/lib/feed-types.ts`, `force-dynamic` + `no-store`). A perp card for SOL, BTC, ETH, each followed by the live Flick pm-AMM markets about that asset, soonest resolution first (unresolved, unexpired, collateral = Flick USDC mint, at most 6).
  - Perp cards: `marketId`, a 25-point hourly 24h sparkline and `open24hUsd` from Pyth Hermes history (needs `PYTH_API_KEY`, server-only; without it both are empty and the card hides them).
  - Prediction cards: `symbol`, `question` (market name), `expiryTs` (the `ResolverConfig` expiry, else `end_ts`), `marketPda`, `probYes` computed from the market's reserves with pm-AMM's math (`Φ((y−x)/L_eff)`, `L_eff = L₀·√(T−t)`), and the asset's 24h Pyth sparkline (pm-AMM keeps no price history).
  - Perp cards carry `stats` (fee, maintenance margin, max leverage, min collateral, long / short OI, the volatility-scaled cap per side, hourly funding, pool TVL, paused). Prediction cards carry `strikeUsd`, `resolverBacked`, `liquidityUsd` (vault balance) and YES / NO holder counts. The size sheet and positions rows render these through `lib/trade-details.ts`.
  - Sentiment: perps `long_count / (long_count + short_count)` from the `Market` account; predictions the share of YES holders among wallets holding YES or NO (`getProgramAccounts` on SPL Token by mint, amount > 0). `null` before the first flick; the bar then reads "no flicks yet". No mocks.
  - Selection: every market with a `ResolverConfig` (read with `getProgramAccounts` on `flick_resolver`, `lib/resolver.ts`), since those settle trustlessly. An asset without one falls back to the deepest (largest `L₀`) market whose name mentions it. Markets with `L₀ = 0` are skipped; they cannot be priced or traded.
  - If the pm-AMM read fails the feed returns perps only.

- **`apps/web` (Next.js PWA):** Mobile-first vertical card feed designed for `390x844` iOS Safari / standalone PWA and desktop fallback. Auto-generates and persists a browser devnet wallet (`useFlickWallet()`) with FIFO HTTP-polling tx confirmation (immune to iOS Safari WebSocket drops and Private Browsing `localStorage` throws).
- **`packages/sdk` (`@flick/sdk`):** Browser-safe TypeScript client (precomputed 8-byte Anchor discriminators, zero `node:crypto`) exposing typed builders and readers for `flick_perps`, `@pm-amm/sdk`, `flick_resolver`, on-chain Pyth reads with staleness/confidence gating, liquidation price calculation, and prediction max-payout estimation.
- **`programs/flick_perps` (`Dx3TxS...He4Rn`):** Shared-pool perpetual futures Anchor program. Holds unified mock USDC (`8Z4XUC...cNiBj`), enforces 1x–10x exact net-collateral leverage, `$1` min collateral, adverse confidence-band execution (`price ± conf`), per-market LVR OI caps (% TVL), Ackerer et al. OI-skewed funding, canonical Pyth Push Oracle shard-0 PDA checks (`-5 <= age <= 30s`, `conf <= 1%`), payout solvency cap, emergency `set_market_paused`, and permissionless pure-index liquidations.
- **`$PREDICT` pm-AMM (`GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`):** Open-source MIT implementation of Paradigm's dynamic pm-AMM (`L_t = L_0 * sqrt(T - t)`). Handles binary YES/NO swaps, liquidity decay, solvency checks, and post-resolution claims.
- **`programs/flick_resolver` (`8Vy8Rb...9UzDj`):** Trustless permissionless Anchor CPI adapter. `create_pyth_market` atomically creates a `$PREDICT` pm-AMM market with a 0-byte `market_authority` PDA (zero human key, zero front-running). After `expiry_ts`, anyone calls `resolve_with_pyth`, which verifies the canonical Pyth Push Oracle PDA (`publish_time >= expiry_ts`, `-5 <= age <= 30s`, `conf <= 1%`) and CPIs into `pm_amm::resolve_market`.
- **Pyth & Helius RPC:** live prices are read from Pyth's canonical sponsored on-chain `PriceUpdateV2` PDAs over Helius devnet RPC; Pyth Hermes (API key, server-side) supplies 24h history. Helius Developer RPC handles all client and API reads/writes.

## Data Flow: One Perp Swipe

1. User drags a perp card (e.g. `SOL`) past the projected 35% commit threshold (right = long, left = short).
2. `apps/web` immediately advances to the next preloaded card and shows a non-blocking pending toast (`"longing SOL · $10 · 5x"`).
3. `executePerpSwipe` builds `flick_perps::open_position` and enqueues it silently via `useFlickWallet().signAndSend` (FIFO HTTP polling, zero popups).
4. Helius RPC submits the transaction to Solana devnet.
5. `flick_perps::open_position` validates the canonical Pyth Push Oracle PDA (`-5 <= age <= 30s`, `conf <= 1%`), accrues Ackerer funding, deducts `open_fee` (rounded up), computes `size_notional = net_collateral * leverage`, enforces the LVR OI cap, fills at `pyth.price ± pyth.conf`, transfers USDC collateral to the pool vault, and creates the `Position` PDA. After the pending upgrade ([upgrade.md](upgrade.md)): the OI cap is volatility-scaled from `MarketRisk`, 20% of the fee goes to `Insurance`, a same-side swipe adds to an existing position (blended entry), and an opposite-side swipe settles it and opens the new side.
6. On confirmation, the toast turns green (`"longed SOL · $10 · 5x"` + devnet Explorer link) and the Positions Sheet badge increments.

## Data Flow: Take-Profit / Stop-Loss (upgraded program)

1. In the positions sheet the user taps a perp row, then a chip (e.g. take profit `+10%`). `useTrader().setTriggers` sends `set_triggers`, which stores the prices and the position's `opened_at` in `TriggerOrder` (`["trigger", position]`).
2. While the app is open, the feed compares each order with the live on-chain Pyth index every second and sends `execute_trigger` with the wallet as keeper once it is crossed.
3. Otherwise `/api/keeper`, called every 5 minutes by `.github/workflows/keeper.yml`, finds crossed orders with `getProgramAccounts` and executes them with `KEEPER_SECRET_KEY`.
5. A manual close or a liquidation closes the order too (the SDK passes the `TriggerOrder` PDA as a trailing account; live since audit #8), so a reopen in the same second starts without one.
4. `execute_trigger` re-checks the crossing on-chain, settles the position at the conf-band exit, pays the keeper 0.10 USDC from the payout, sends the rest to the owner, and closes both accounts to the owner.

## Data Flow: One Prediction Swipe

1. User drags a prediction card (e.g. `"will SOL be above $200 by fri 4pm UTC?"`) right (`YES`) or left (`NO`).
2. `apps/web` advances the feed and shows a pending toast (`"betting yes · $10"`).
3. `executePredictionSwipe` bundles `SetComputeUnitLimit(1_000_000)` + idempotent YES/NO ATA creation + `$PREDICT` pm-AMM `swap` (`UsdcToYes` / `UsdcToNo`) via `@pm-amm/sdk`.
4. `useFlickWallet().signAndSend` signs silently and confirms over HTTP polling on Helius devnet RPC.
5. The pm-AMM executes the dynamic-curve swap, collects its 2% USDC-leg fee, verifies vault solvency, and mints outcome tokens to the user's ATA.
6. At expiry `T`, `/api/keeper` (or anyone) posts the Pyth update published at the expiry second and calls `flick_resolver::resolve_with_pyth`, which accepts only a verified update in `[expiry, expiry + 2s]` and CPIs into `pm_amm::resolve_market`. Winners tap `"claim"` in the Positions Sheet (`claimPredictionWinnings`, 1 winning token = 1 USDC).
