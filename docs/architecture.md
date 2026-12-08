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
    SOCIAL["/api/handles, /api/market, /api/trader,\n/api/leaderboard, /api/og"]
    PUSH["/api/push-prices\n(keeps on-chain Pyth fresh)"]
    KEEPER["/api/keeper (every 5 min)\n(TP/SL, resolutions, new markets)"]
    ADMIN["/admin + /api/admin/*\n(Medium Studio + fee telemetry + review)"]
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
    MEMO["SPL Memo v1/v2 (Memo1U...MNo / MemoSq...fcHr)\n(@Usernames + Skin-in-the-Game Takes + Admin Approvals)"]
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
- Positions (`hooks/use-positions.ts`, visibility-aware polling every 10 s + instant refresh on tab return and after each confirmed tx, `Promise.allSettled` isolation): perps via `fetchOpenPerpPositions`; predictions via `lib/prediction-positions.ts`, which batch-reads YES/NO ATAs first in Solana-safe 100-account chunks and calls `pm.fetchMarket` *only* for markets with non-zero shares (>95% fewer browser RPC calls, avoiding `-32602` above 50 markets).
- **Indexed pm-AMM Server Reads (`lib/pm-markets.ts`):** All server routes (`/api/feed`, `/api/stats`, `/api/leaderboard`, `/api/trader`, `/api/admin/status`) and keeper jobs (`resolveSportsMarkets`, `resolveMirrorMarkets`, `ensureCreatorFeeAccounts`) share `fetchFlickMarkets()`, which filters server-side via Solana `memcmp` at byte offset `48` (`collateral_mint = USDC_MINT`), downloading only Flick's ~134 markets (~50 KB, ~166 ms) instead of scanning 20,000+ accounts (~4.5 MB) on the shared devnet program — with a 12 s shared cache, in-flight coalescing, singleton pm-AMM client, and immediate invalidation on `/api/admin/action` mutations.
- Partial close and TP/SL go through `useTrader` with SDK builders (`buildDecreasePositionIx`, `buildSetTriggersIx`, `buildCancelTriggersIx`, `buildExecuteTriggerIx`) and 429-resilient `signAndSend` (`lib/send-tx.ts`). `hooks/use-trigger-orders.ts` (visibility-aware polling) reads the wallet's orders and whether the upgraded program is live (the `Insurance` PDA exists).
- **`GET /api/keeper`** (`Authorization: Bearer $CRON_SECRET`, `maxDuration` 60s): scans every `TriggerOrder` (`getProgramAccounts` by discriminator and size), checks the live on-chain Pyth price, and sends `execute_trigger` for each order hit, signed by `KEEPER_SECRET_KEY`. Then resolves every expired, unresolved `flick_resolver` market: fetches the Hermes update published at the expiry second, posts it through the Pyth receiver and calls `resolve_with_pyth` in one batch. `.github/workflows/keeper.yml` calls it every 5 minutes (repo secret `CRON_SECRET`, optional repo variable `KEEPER_URL`).
- **Server libs:** `lib/pm-markets.ts` (indexed `memcmp` offset-48 pm-AMM market fetcher + shared cache), `lib/db.ts` (optional Neon Postgres `@neondatabase/serverless` auto-migrated schema for `handles`, `community_approvals`, `admin_activity`, and `user_follows` with seamless Solana SPL Memo fallback), `lib/keeper-jobs.ts` (execute reached TP/SL, resolve expired markets, chunked account reads), `lib/price-push.ts` (`pushPrices(force)`), `lib/market-admin.ts` (Pyth-derived terms, `create_pyth_market` + deposit, mint test USDC, keeper USDC transfers), `lib/perp-accounts.ts` (decoders for `Pool`, `Market`, `MarketRisk`, `Insurance`, plus funding and OI-cap math mirroring the program), `lib/admin-auth.ts` (constant-time Bearer check). Routes stay thin.
- **`GET /api/admin/status`, `POST /api/admin/action`** (`Authorization: Bearer $ADMIN_SECRET`, falling back to `CRON_SECRET`): zero-flash Light/Dark Medium-style Writing & Partner Studio (`components/admin-panel.tsx`) with live revenue & trading-fee telemetry (`fees`: keeper USDC balance & 1% creator-fee pool count, interactive category liquidity bar chart, keyless `flick_resolver` PDA `creator_usdc` accrual, pm-AMM vault liquidity, perps cumulative fees), 1-click Copy Keeper Address (with live SOL balance), **Send USDC** (`From Keeper` transfer or `Mint Devnet` to any wallet or `@username`), unified searchable `allMarkets` directory across all Flick namespaces, and the **Community Markets Review Queue**. Actions: `run-keeper`, `push-prices` (forced), `resolve` (Pyth), `resolve-keeper-market` (manual YES/NO override for expired keeper-owned Sports/Mirror markets), `propose-market`, `create-market`, `add-liquidity`, `fund-keeper`, `send-usdc`, `sports-next`, `mirror-next`, and `approve-market` (keeper-signed SPL Memo v1 tagged with `APPROVALS_INDEX_KEY` + Neon `community_approvals` upsert). Per-call caps: $10k liquidity, $50k mint/transfer.
- **User-created prediction markets & `$PREDICT` pm-AMM ID namespaces** (`components/create-market-sheet.tsx`, `lib/create-market-client.ts`, `lib/community-markets.ts`, `app/api/propose-terms/route.ts`, `app/api/stats/route.ts`):
  - **Mode A (Price Target — Trustless Pyth):** `GET /api/propose-terms` returns Black-Scholes `Φ(d₂)` opening odds (`expiryTs ∈ [now + 60s, now + 365d]`); `createUserPythMarket` builds `flick_resolver::create_pyth_market` using browser-safe `DataView` encoding (no Node-only `Buffer.writeBigUInt64LE`), then atomically creates `marketAuthority`'s `creator_usdc` ATA and deposits initial USDC liquidity (`$50 · $100 · $250` presets or custom `$10–$10,000`). Joins the public feed immediately.
  - **Mode B (Custom Question — 1% Creator Fees):** `createUserCustomMarket` creates a pm-AMM market via `initializeMarket` + `depositLiquidity` with the user's wallet as `authority` (receiving half of the 2% swap fee natively via `creator_usdc` and resolving YES/NO in `PredictionSheet` after close). Uses the dedicated `5_000_000_000..5_999_999_999` namespace, tradable immediately via direct share links (`/api/feed?include=<pda>`) and gated from the public SWR feed until approved in `/admin` (permanent keeper-signed SPL Memo v1 tagged with keyless `APPROVALS_INDEX_KEY` PDA + Neon Postgres backfill so approvals never scroll off behind keeper Pyth/market transactions).
  - **Disjoint `$PREDICT` pm-AMM Market ID Namespaces:**
    - `5_000_000_000 .. 5_999_999_999` — User-created Custom Questions (Mode B, `/admin` moderated)
    - `6_000_000_000 .. 6_999_999_999` — World (`world.xyz`) mirrored markets (`6e9 + fnv1a(ticker) % 1e9`)
    - `7_000_000_000 .. 7_999_999_999` — TheSportsDB sports markets (`7e9 + idEvent`)
    - `8_000_000_000 .. 8_999_999_999` — Panta mirrored markets (`8e9 + fnv1a(marketId) % 1e9`)
    - `9_000_000_000 .. 9_999_999_999` — Polymarket mirrored markets (`9e9 + polymarketId`)
    - `Date.now()` (`~1.7e12`) — Trustless `flick_resolver` Pyth price markets (keeper & user Mode A)
  - **`GET /api/stats`** (60 s server cache + Edge SWR `s-maxage=30, stale-while-revalidate=60` + coalesced `memcmp` reads): verifiable on-chain telemetry across `$PREDICT` pm-AMM (markets by category, vault liquidity, unique outcome holders, community creators, observed market txs) and `flick_perps` (TVL, cumulative fees, open swipes, open interest).
- **Sports** (`lib/sports.ts`): TheSportsDB fixtures (11 leagues, 12 clubs, marquee first), event lookups, badges, embed-verified highlights (YouTube oEmbed check), TV listings. Keeper jobs `ensureSportsMarkets` (`7e9 + idEvent`, opening price from Polymarket else World home-win quote, $100 liquidity) and `resolveSportsMarkets` (YES if home won, NO otherwise, once final; unfinished matches do not count against `MAX_RESOLUTIONS_PER_RUN`).
- **Other venues & mirrors** (`lib/venues.ts`, `lib/external-markets.ts`, `ensureMirrorMarkets` / `resolveMirrorMarkets` in `lib/keeper-jobs.ts`):
  - **World (`world.xyz`, `WORLD_API_KEY`, `6e9` ids):** active events cached slimmed in memory for 5 min (avoiding Next's 2 MB fetch-cache limit), mirrored at World's mid price (`yesBid`/`yesAsk`) and settled from `yesRedemptionValue`. Also matches home-team World markets on sports cards.
  - **Panta (`PANTA_API_KEY`, `8e9` ids):** reads `{ categories }`, mirrors at market-detail `yesPrice`, settles from `resolution-summary` `outcome`, credits `"Powered by Panta"`.
  - **Polymarket (public Gamma, `9e9` ids):** weather, culture, tech, science, economy, politics, NFL, and tennis; mirrors closest to 50% closing in 2 h–10 d (skipping bucketed multi-outcome events) and settles from closed `outcomePrices`.
  - Keeper creates up to 4 mirrors per round (World first, uncovered categories first, stopping at 4 live per category); `bestGap()` flags ≥ 3¢ cross-venue gaps.
- **Card imagery & render cadence** (`components/card-backdrop.tsx`, `components/feed-card.tsx`, `lib/logos.ts`, `public/logos/`): theme-native 5-layer editorial cards across all 7 themes (**Satoshi** font everywhere). Perps and price predictions render subtle brand ambient lighting + smooth Bezier sparklines; sports render framed 16:9 (`18px`-radius) control-free YouTube highlights (`youtube.com/embed`, `1.75×` overscan crop, `enablejsapi=1` + fallback reveal, dual-team gradient fallback); mirrored World/Polymarket/Panta cards render framed 16:9 photos with a high-contrast `via <source>` pill over a bottom scrim. `FeedCard`'s 1-second countdown timer is gated exclusively to the active, visible prediction card.
- **Trading view for every card** (`components/feed-card.tsx` `tapHandler`, `components/market-sheet.tsx`, `components/prediction-sheet.tsx`, `components/market-bits.tsx`): a tap anywhere on the card body (< 8 px, < 350 ms) opens a calm detail sheet (`MarketSheet` or `PredictionSheet`):
  - Smooth area line chart by default (plus optional candles toggle on perps, strike reference line on Pyth predictions, Polymarket 7-day history via `/api/history`, or Cleveland–McGill common-baseline venue comparison bars).
  - 3 clean tabs: **Overview** (2×2 key metrics, settlement terms, creator `Resolve YES/NO` on expired Mode B markets, Phoenix/external links), **Takes** (100% on-chain SPL Memo v1/v2 skin-in-the-game theses with Mirror/Fade), and **Holders** (on-chain positions/shares with live PnL + recent decoded trades; tapping any wallet opens `TraderSheet`).
- **Selling predictions & clearing settled losses** (`useTrader().sell`, `useTrader().clearLost`, `quoteSellMinOutputMicro` in `lib/prediction-quote.ts`, `isLostPosition` in `lib/prediction-positions.ts`): before resolution a prediction closes by selling its shares back to the pool with pm-AMM's `yesToUsdc` / `noToUsdc` swap (bisection with SDK's `φ` and `Φ`, minus 2% fee and slippage). After expiry the row shows "Resolving"; after resolution, winners get **Claim** at the top of Portfolio, while resolved losses move out of the active count and TopBar badge into a collapsible **`Settled · Lost (N)`** section where **`Clear`** / **`Clear all`** re-verifies each market is lost on-chain, burns the exact SPL token balance, and closes the ATA (batched up to 6 per tx) to reclaim `~0.002 SOL` rent per account.
- **Feed serving** (`app/api/feed/route.ts`, `hooks/use-feed.ts`, `components/card-stack.tsx`): the public inventory is shared per instance, rebuilt in the background when older than 20 s (stale-while-revalidate), and served with `Cache-Control: public, s-maxage=20, stale-while-revalidate=60` for Vercel's edge (with degraded perps-only responses never poisoning server, edge, or `localStorage` caches). Direct deep links (`?include=<pda>`) bypass full rebuilds via a fast single-market fetch (`no-store`) and prepend pending/newly-created cards (while blocking admin-hidden markets). Clients start from the last saved feed in `localStorage` (`flick_feed_cache_v1`, ≤ 6 h old, < 400 KB) and refresh every 30 s; new cards splice smoothly three apart, and newly pinned/created cards jump to slot 0 immediately.
- **Confirmation gate & Instant mode** (`components/confirm-sheet.tsx`, `card-stack.tsx` `onTradeIntent` / `commitRef`, `swipe-card.tsx`): by default every left/right swipe, arrow key, Action Dock button, trading-view button, and size-sheet trade opens a compact confirm sheet showing side, amount, payout or liquidation price, and an optional 140-character on-chain take (attached as a signer-only SPL Memo v2 instruction in the same transaction). `Settings → Trading → trade confirmation → instant` skips the sheet for immediate one-flick execution.
- **Browse first & Landscape Guard** (`components/app.tsx`, `onboarding.tsx`, `landscape-guard.tsx`): the feed opens for everyone with no welcome wall. Wallet setup (passkey with Android/iOS two-step recovery, sign in, **Import Private Key**, or continue without a passkey) appears only when someone confirms a trade without a wallet, with `"Not Now, Keep Browsing"`. The waiting trade's confirmation reopens once a wallet is ready. On compact mobile landscape viewports (`max-height: 500px` and `orientation: landscape`), `LandscapeGuard` renders a pure-CSS **Rotate to portrait** overlay (mounted on `/`, not `/admin`).
- **Desktop input** (`components/card-stack.tsx`): ← / → trade, ↑ and ↓ skip, and trackpad two-finger swipes or mouse wheels skip one card per gesture (60 px delta, 350 ms quiet lock). Sideways scrolling never trades.
- **Keeper rounds** (`lib/keeper-round.ts`): `runKeeperRound` executes TP/SL, settles price, sports, and mirrored markets, creates up to 4 mirrors + 1 sports + 1 rolling price market per run, then runs `ensureCreatorFeeAccounts`. `/api/keeper` (cron every 5 min) and `/api/feed` (`after()`, at most once per 4 min per instance) both run it.
- **Creator fee accounts** (`ensureCreatorFeeAccounts` in `lib/keeper-jobs.ts`): pm-AMM's `swap` pays half its 2% fee to `creator_usdc` (`market.authority`'s USDC ATA). User Mode A creation initializes the resolver PDA's `creator_usdc` ATA atomically; the keeper also backfills any missing Flick-owned/resolver ATAs (capped at 15 per round with SOL reserve check, Audit #10).
- **Transactions and balances** (`lib/send-tx.ts`, `lib/key-vault.ts`, `components/balance-provider.tsx`, `hooks/use-activity.ts`): `sendAndConfirm` accepts either a server `Keypair` or a non-extractable browser `VaultSigner`, enforces `assertAllowedTransaction` (program + SPL Token/System opcode allowlist), retries blockhash reads and sends on 429, polls signature status with backoff (0.5 → 2 s) for 45 s, and reports "not confirmed yet" instead of false failure. `BalanceProvider` batches SOL and USDC reads in one `getMultipleAccountsInfo` every 15 s (visibility-aware) and after each tx, keeping last good values on RPC errors. `useActivity` uses cached single-tx `getTransaction` reads compatible with free-tier Helius.
- **Fresh price before a perp transaction** (`ensureFreshPrice` in `hooks/use-trader.ts`): open, close, partial close and TP/SL check on-chain Pyth age first; above 20 s they call `/api/push-prices` and wait up to 8 s.
- **Usernames, Takes & Social APIs** (`lib/handles.ts`, `lib/db.ts`, `components/handles-provider.tsx`, `app/api/handles/route.ts`, `lib/social.ts`, `lib/market-activity.ts`, `app/api/market/route.ts`, `app/api/trader/route.ts`, `app/api/leaderboard/route.ts`, `app/api/og/route.tsx`):
  - **Usernames (`@handle`, `GET`/`POST /api/handles`):** when Neon Postgres (`DATABASE_URL`) is connected, `POST /api/handles` verifies a fresh Ed25519 signature produced via `wallet.signMessage` (non-extractable vault key) + rate limit and enforces SQL `PRIMARY KEY(wallet)` + `UNIQUE(handle)`, auto-backfilling existing on-chain handles; when unset (or on transient DB error), falls back seamlessly to wallet-signed SPL Memo v1 (`flick:handle:v1:<handle>`) indexed under `HANDLES_INDEX_KEY` and signer-verified via single-tx `getParsedTransaction`. `HandlesProvider` exposes `handleOf`, `labelOf`, `avatarText`, and `checkAvailability` across every surface.
  - **Takes:** trade-attached takes use signer-only SPL Memo v2 in the trade tx; standalone holder takes use SPL Memo v1 (`Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo`) with `marketKey` read-only (since Memo v2 requires all passed accounts to sign). Decoded in `lib/market-activity.ts` (zero DB), tagged with live verified position status + Mirror / Fade.
  - **`GET /api/market?id=0|1|2` & `?pm=<pda>`** (10 s cache + inflight dedup): live holders, decoded trades, and takes.
  - **`GET /api/trader?wallet=<pubkey>`** (`memcmp` offset-48 reads + 20 s cache + inflight dedup): full open book (winners & losers), avg leverage, open ROI, and Bayesian-shrunk Brier score (`m = 3`).
  - **`GET /api/leaderboard`** (`memcmp` offset-48 reads + 45 s server cache + Edge SWR `s-maxage=20, stale-while-revalidate=45` + inflight dedup): Forecasters by Bayesian-shrunk Brier, Perp Traders by leverage-adjusted open ROI (`LeaderboardSheet`, opened from the `Leaders` pill in `PositionsSheet`).
  - **`GET /api/og`** (Edge `ImageResponse`, `1200×630` PNG, edge-cached): dynamic Call Receipt cards for deep links (`/?card=<id>&title=...&side=...&ref=...`).
- **Phoenix** (`app/api/phoenix/route.ts`, `hooks/use-phoenix.ts`): mainnet mark price for SOL / BTC / ETH from `perp-api.phoenix.trade`, 3 s server cache + in-flight coalescing + Edge SWR (`s-maxage=4, stale-while-revalidate=8`), polled every 5 s while visible.
- **Themes** (`lib/themes.ts`, `app/globals.css`): **7 themes** (`medium` default, `medium-dark`, `night`, `sky`, `butter`, `paper`, `matcha`) + zero-flash `/admin` Light/Dark CSS variables (`--adm-*`) applied before first paint via `THEME_BOOT_SCRIPT`.
- **Non-Extractable WebCrypto Key Vault & Passkey Wallet** (`lib/key-vault.ts`, `lib/passkey.ts`, `hooks/use-passkey.ts`, `lib/wallet-sweep.ts`, `components/WalletProvider.tsx`): WebAuthn PRF → HKDF-SHA-256 → 32-byte Ed25519 seed imported via RFC 8410 PKCS#8 into a **non-extractable WebCrypto `Ed25519` `CryptoKey` (`extractable: false`)** stored in IndexedDB (`flick_key_vault_v2`) with zero stored seed bytes for passkey wallets, automatic lossless migration & scrubbing of legacy `localStorage`, automatic `DataCloneError` fallback to non-extractable `AES-256-GCM` wrapping in IndexedDB, biometric-gated export, zero `keypair` exposure on React context, strict CSP + HSTS, and **Import Private Key**; securing sweeps SOL/USDC first and blocks if active (non-lost) positions exist.
- **Assets** (`lib/assets.ts`): SOL, BTC, ETH, PYTH, DOGE, XRP, HYPE (`GET /api/spot`, 2 s server cache + in-flight coalescing + Edge SWR `s-maxage=3, stale-while-revalidate=6`).
- **Feed order** (`lib/feed-order.ts`, `components/card-stack.tsx`): ranked rounds (MMR + novelty + exploration), seen state in `localStorage` `flick_seen_v1`.
- **Rolling markets** (`ensureRollingMarkets` in `lib/keeper-jobs.ts`): daily 20:00 UTC per asset + 4-hour SOL/BTC/ETH intraday slots while keeper holds ≥ 0.08 SOL.
- **Settings** (`components/settings-provider.tsx`, `localStorage` `flick_settings_v1`): trade confirmation (`confirm` / `instant`), speed (`normal` / `fast` / `turbo` priority fee), slippage (`0.5–5%`), blind mode, haptics, and theme.
- **`POST /api/push-prices`** (no auth, `maxDuration` 60 s): refreshes sponsored `PriceUpdateV2` accounts via `PythSolanaReceiver` shard 0 whenever > 15 s old (10 s cooldown, concurrent calls coalesced).
- `lib/buffer-polyfill.ts` installs `buffer` v6 globally for SDK BigInt writes; `create-market-client.ts` uses pure `DataView`.

### Data sources (`apps/web`)

- **Live perp prices:** the browser calls `fetchPythPricesOnChain` (`@flick/sdk`) every second against `NEXT_PUBLIC_SOLANA_RPC_URL`.
- **`GET /api/feed`** → `{ cards: FeedCard[], predictionMarkets: string[], updatedAt }` (`s-maxage=20, stale-while-revalidate=60`, or `no-store` with `?include=<pda>`): up to 40 Pyth predictions, 20 approved community markets, 12 sports fixtures, and 40 mirrored World / Polymarket / Panta markets (capped at 5 per source and category), alongside SOL/BTC/ETH perps.
  - Perp cards carry `stats` (fee, maintenance margin, max leverage, min collateral, OI, vol-scaled cap, funding, pool TVL, paused) + 24h Pyth (or Coinbase fallback) sparkline.
  - Prediction cards carry `probYes` (`Φ((y − x) / L_eff)`), `strikeUsd`, `resolverBacked`, `liquidityUsd`, YES/NO holders, optional `event` / `external` / `venues` / `gap`, and `creator` / `community` / `pendingReview` for Mode B community markets.
  - Sentiment: perps `long_count / (long_count + short_count)`; predictions share of YES holders (`getProgramAccounts` on SPL Token by mint, amount > 0). Zero mocks.
- **`apps/web` (Next.js PWA):** Mobile-first vertical card feed (`390x844` iOS Safari / standalone PWA + desktop). Embedded devnet wallet (`useFlickWallet()`) with FIFO HTTP-polling tx confirmation.
- **`packages/sdk` (`@flick/sdk`):** Browser-safe TypeScript client (precomputed 8-byte Anchor discriminators, zero `node:crypto`).
- **`programs/flick_perps` (`Dx3TxS...He4Rn`):** Shared-pool perpetual futures Anchor program (deployed & live on devnet with Audit #8 upgrade `34osju…MAHQR7`): netting, vol-scaled LVR OI caps, 20% fee `Insurance`, partial close, TP/SL `TriggerOrder` closed with position, adverse conf-band fills, canonical Pyth shard-0 PDA gate, and permissionless pure-index liquidation.
- **`$PREDICT` pm-AMM (`GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`):** Open-source MIT implementation of Paradigm's dynamic pm-AMM (`L_t = L_0 √(T − t)`). Handles binary YES/NO buys, early sells, liquidity deposits, 2% fee split (50% protocol / 50% market creator), solvency checks, and claims.
- **`programs/flick_resolver` (`8Vy8Rb...9UzDj`):** Trustless permissionless Anchor CPI adapter (`create_pyth_market` with 0-byte `market_authority` PDA + `resolve_with_pyth` pinned to `[expiry, expiry + 2s]`).

## Data Flow: One Perp Swipe

1. User drags a perp card (e.g. `SOL`) past the projected 35% commit threshold (right = long, left = short), or taps the Action Dock.
2. In default **confirm** mode, the card springs back and `ConfirmSheet` shows side, size, position notional, liquidation price, and an optional 140-character on-chain take (in **instant** mode, it trades immediately).
3. On confirm, the card flies out, the next preloaded card advances, and a non-blocking pending glass pill toast appears (`"longing SOL · $10 · 5x"`).
4. `executePerpSwipe` builds `flick_perps::open_position` (plus optional signer-only SPL Memo v2 take) and enqueues it silently via `useFlickWallet().signAndSend`.
5. `flick_perps::open_position` validates the canonical Pyth Push Oracle PDA (`-5 <= age <= 30 s`, `conf <= 1%`), accrues Ackerer funding, deducts `open_fee` (80% LP / 20% `Insurance`), enforces the volatility-scaled LVR OI cap, fills at `pyth.price ± pyth.conf`, and nets against any existing position (blended entry on same side, settle-and-flip on opposite side).
6. On confirmation, the toast turns green (`"longed SOL · $10 · 5x"` + post-swipe crowd contrast + devnet Explorer link) and the Positions pill count increments.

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
