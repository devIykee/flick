# flick

Swipe to trade perpetuals and prediction markets on Solana. One card, one decision, one flick.

Browse straight away — no sign-up wall. Swipe right to go long or bet yes, left to go short or bet no, up to skip. Every trade is a real Solana devnet transaction, signed silently by an embedded wallet that a passkey can restore on any device.

- **Live app:** https://flickperps.vercel.app (Solana devnet, test funds only)
- **Live on-chain stats:** https://flickperps.vercel.app/api/stats (real devnet `$PREDICT` pm-AMM & `flick_perps` telemetry)
- **Built for:** Solana Foundation **Perps and Prediction Markets** hackathon, Dec 2026 (Main Track + `$PREDICT` pm-AMM bounty). Partners and how each is used: [docs/partners.md](docs/partners.md)

## Why it exists

Trading apps make people learn order books, leverage menus and wallet pop-ups before their first trade. flick puts one market on one card with the numbers that matter, and makes the trade a gesture. Under the card are real on-chain markets: a shared-pool perps engine (`flick_perps`) and the `$PREDICT` pm-AMM. Price markets settle from Pyth with no admin key.

## Why `$PREDICT` pm-AMM

flick's swipe-to-predict loop and user-created binary markets depend directly on Paradigm's dynamic pm-AMM (`L_t = L_0 √(T − t)`):

- **vs. Order Books (CLOBs):** New long-tail or user-created markets have zero resting market makers. A single swipe or a creator seeding `$50–$250` (customizable from `$10` to `$10,000`) on pm-AMM gets instant, continuous two-sided quotes (buy YES, buy NO, and early **Sell** back to USDC) from block 1.
- **vs. Constant-Product AMMs (`x·y = k`):** Binary tokens expire to `$0` or `$1`; static CPMMs suffer catastrophic Loss-Versus-Rebalancing (LVR) as expiry approaches because variance concentrates near `T`. Dynamic pm-AMM decays liquidity with `√(T − t)` so LPs face constant expected LVR across the market's lifetime.
- **vs. LMSR & Parimutuel:** LMSR requires subsidizing an unbounded worst-case loss and is awkward for permissionless LP deposits; parimutuel locks funds until resolution with no live mid-market odds or early exit. pm-AMM gives exact Gaussian probability pricing (`Φ((y − x) / L_eff)`), instant early **Sell** (`yesToUsdc` / `noToUsdc`), and a native **2% swap fee split 50/50** between the protocol and the market creator (`market.authority`) — directly incentivizing creators to pose great questions and bring traders.

## What you can do

- **Perps on SOL, BTC, ETH** (`flick_perps`): 2–10x, live on-chain Pyth price, liquidation and fees shown before you trade, partial close, take-profit and stop-loss. Long and short are netted per market. Tap the card body (`›`) for smooth area line or candlestick charts (5m–1d), live on-chain holders with PnL, recent trades, on-chain takes, market numbers, and Phoenix's price.
- **Prediction markets** (`$PREDICT` pm-AMM):
  - **Create your own markets (`+` in the top bar):**
    - **Price Target (Mode A — Trustless Pyth):** pick any listed Pyth asset, strike, duration, and USDC seed liquidity (`$50 · $100 · $250` presets or custom `$10–$10,000`); preview Black-Scholes opening odds (`Φ(d₂)` via `/api/propose-terms`) and launch permissionlessly through `flick_resolver::create_pyth_market` directly onto the public feed with zero admin key.
    - **Custom Question (Mode B — Earn 1% Creator Fees):** pose any Yes/No question directly on `$PREDICT` pm-AMM (`5_000_000_000..5_999_999_999` namespace) with your wallet as authority (earning half of the 2% swap fee natively via `creator_usdc` and settling Yes/No in-app after expiry). Tradable immediately via your share link (`/?card=prediction-<pda>`) and reviewed in `/admin` for eligibility (stored permanently on-chain via keeper-signed SPL Memo v1 tagged with `APPROVALS_INDEX_KEY` + Neon Postgres persistence) before joining the global public feed.
  - **Early Exit (Sell) & Graceful Settled Losses:** close any open prediction position before resolution by selling YES/NO shares back to the pm-AMM pool (`yesToUsdc` / `noToUsdc`) with accrued-curve slippage protection (`quoteSellMinOutputMicro`), **Claim** `1 winning share = 1 USDC` after settlement, or clear settled losing positions from the collapsible **`Settled · Lost`** drawer via on-chain SPL `Burn` + `CloseAccount` to **reclaim `~0.002 SOL` rent per cleared position**.
  - Crypto price questions on seven Pyth assets ("will SOL be above $62 by monday 6pm UTC?"). Strikes sit at spot, opening odds come from realized volatility, and settlement is trustless from Pyth at the expiry second.
  - Football, NBA, NFL and NHL matches ("will Arsenal beat Real Madrid?") with team badges, framed control-free official highlights (`1.75×` overscan, server-verified embeddable via YouTube oEmbed), and where to watch. flick's keeper settles these from the final score; the card says so.
  - Real-world questions mirrored live from **World (`world.xyz`)**, **Polymarket**, and **Panta** at their live price and settled from their result.
  - Cross-venue comparison showing Polymarket, World, and Panta beside flick, with a "gap" flag when buying YES on one and NO on another costs under `$0.97`.
- **Safe, fast execution & performance engineering:**
  - **Browse first:** the feed loads immediately (indexed Solana `memcmp` offset-48 pm-AMM queries cutting RPC bandwidth ~99%, Vercel Edge SWR caching across `/api/feed`, `/api/stats`, `/api/leaderboard`, `/api/spot`, `/api/phoenix`, visibility-aware client polling, and `localStorage` saved feed for ~0.6 s repeat opens); wallet setup appears only when you confirm your first trade, with `"Not Now, Keep Browsing"`.
  - **Confirmation gate + Instant mode:** by default every swipe, tap, or key raises a compact confirmation sheet showing side, size, payout/liquidation, and an optional on-chain take (submitted in the same Solana tx). Power users can switch `Settings → Trading → trade confirmation` to **instant** for one-flick execution.
- **Calm editorial visual craft & intuitive UX:** **Satoshi** variable typography across the entire app and `/admin`, **Medium** light default theme (+ **Medium Dark** and 5 additional WCAG-checked themes = **7 themes** applied before first paint), 5-layer cards with framed 16:9 media windows and smooth Bezier sparklines, streamlined top bar (`+` Create Market + unified Wallet balance pill with open-position badge opening the `Positions · Wallet · Settings` hub with a header **`Leaders`** pill), unified thumb-zone Action Dock (`Short · Skip · Long` / `No · Skip · Yes` with live cents) alongside 120fps swipe physics, floating pill toasts, and a CSS-driven mobile landscape **Rotate to portrait** guard (`LandscapeGuard`).
- **Research-grounded social trading (on-chain + optional Neon Postgres):**
  - **Usernames (`@handle`, `/api/handles`):** claim or edit a globally unique `@username` directly from Wallet — backed by Neon Postgres (`UNIQUE(handle)` + Ed25519 signature verification) when `DATABASE_URL` is configured, and falling back seamlessly to 100% on-chain wallet-signed SPL Memo v1 (`flick:handle:v1:<handle>`) indexed under `HANDLES_INDEX_KEY`. Shown across Leaderboard, TraderSheet, Takes, Holders, Community Cards, Call Receipts, and `/admin`.
  - **Deep-linked Call Receipts (`/api/og`):** share any market or open position as a dynamic `1200×630` OpenGraph PNG card (`/?card=<id>&side=...&ref=...`) that opens directly on the shared card.
  - **In-app Trader Sheet (`/api/trader`):** tap any wallet in Holders, Feed, Takes, or Leaderboard to view their full open book (winners & losers), average leverage, open ROI, and Bayesian-shrunk Brier score; **private Follow** (zero public follower counts) and anti-herd **Mirror / Fade** opening `SizeSheet` at your own size & leverage.
  - **100% On-Chain Skin-in-the-Game Takes:** trade-attached takes ride as signer-only SPL Memo v2 instructions in the trade tx; standalone holder takes use SPL Memo v1 (`Memo1Uhk...MNo`) carrying the market key read-only — zero external DB, stamped with live verified position status.
  - **Skill-first Leaderboard (`/api/leaderboard`):** Forecasters ranked by Bayesian-shrunk Brier Score (`m = 3`) and Perp Traders by leverage-adjusted open ROI — never follower count or raw `$` PnL.
  - **Blind Mode + Crowd Contrast:** hide crowd sentiment before swiping (`Settings → Trading → Blind Mode`), then see post-swipe crowd contrast (`"faded 68% short"` / `"with 72% crowd"`) on confirmed toasts.
- **A feed that does not loop:** cards are ranked each round by what you have not seen, what moved since you looked, what closes soon and what you hold, with variety between assets. Refreshes arrive every 30 s and slot new cards smoothly a few cards ahead.
- **Non-extractable embedded wallet (no wallet app, no Face ID per trade):** private keys live inside a **non-extractable WebCrypto `Ed25519` `CryptoKey` (`extractable: false`) in IndexedDB** (`lib/key-vault.ts`, with automatic `AES-256-GCM` fallback, zero plaintext in `localStorage`, transaction program + opcode allowlist blocking SPL `Approve`/`SetAuthority` & System `Assign`/`Allocate`, strict CSP + HSTS, and live security badge in Wallet). Once linked to a **Passkey** (WebAuthn PRF with Android/iOS two-step `Finish Passkey Setup` recovery), zero extractable key material exists in browser storage — swipes sign silently in ~0.1 ms while **Verify & Copy Key** requires Face ID / Touch ID. Also supports **Import Private Key**, `@username` claiming, QR receive (zero `dangerouslySetInnerHTML`), one-tap faucet (`0.10 SOL` + `$500` mock USDC), and recent activity with explorer links.
- **Settings:** horizontal underline section tabs (`Appearance`, `Trading`, `Network`, `Learn`, `About`): default size and leverage, trade confirmation (confirm / instant), transaction speed (priority fee), prediction slippage, blind mode, haptics, **7 themes**, tutorial replay, and network / oracle status.
- **Operators:** `/admin` is a zero-flash Light/Dark Medium-style Writing & Partner Studio (`Overview`, `Review Queue`, `All Markets`, `Write Market`, `Activity`) with live trading-fee & revenue telemetry (keeper 1% pm-AMM creator fees, interactive category liquidity bar chart, resolver PDA accrual, perps pool fees), **1-click Copy Keeper Address** (with live SOL balance), **Send USDC** to any wallet or `@username` (`From Keeper` transfer or `Mint Devnet`), unified searchable control over every market (manual `Settle YES / NO` override for expired keeper markets, `+$100` liquidity, `Preview Card ↗`), and the **Community Markets Eligibility Review Queue** (permanent on-chain SPL Memo v1 + `APPROVALS_INDEX_KEY` + Neon Postgres).

## How it works

```
apps/web (Next.js PWA) ──signs──▶ Solana devnet
   │                               ├─ flick_perps      shared-pool perps (Pyth ≤30 s, conf-band fills, vol-scaled OI caps, insurance)
   │                               ├─ $PREDICT pm-AMM  prediction pools (dynamic pm-AMM + early Sell + user custom markets)
   │                               ├─ flick_resolver   creates Pyth-settled pm-AMM markets, resolves at the expiry second
   │                               └─ SPL Memo v1/v2   on-chain @usernames (HANDLES_INDEX_KEY) + takes + approvals (APPROVALS_INDEX_KEY)
   ├─ lib/key-vault.ts       non-extractable WebCrypto Ed25519 CryptoKey in IndexedDB + program/opcode allowlist + CSP/HSTS
   ├─ Neon Postgres (opt.)   strict-unique @handles, instant community_approvals backfill & persistent admin_activity
   ├─ lib/pm-markets.ts      indexed Solana memcmp (offset 48) pm-AMM reads (~99% less RPC bandwidth) + 12 s shared cache
   ├─ /api/feed              SWR edge-cached inventory (s-maxage=20) + approved community cards (+ ?include=<pda> direct preview)
   ├─ /api/propose-terms     public Black-Scholes Φ(d₂) opening-odds preview for user-created Pyth price markets
   ├─ /api/stats             verifiable on-chain $PREDICT pm-AMM & flick_perps traction metrics (edge SWR 30s/60s)
   ├─ /api/handles           global @username registry (Neon Postgres + Ed25519 POST, fallback to signer-verified SPL Memo v1)
   ├─ /api/market            live on-chain holders, decoded trade feed, and SPL Memo takes per market
   ├─ /api/trader            in-app trader open book, ROI, avg leverage & Bayesian-shrunk Brier calibration
   ├─ /api/leaderboard       skill-first Forecasters (Brier) and Perp Traders (leverage-adjusted ROI, edge SWR 20s/45s)
   ├─ /api/og                dynamic 1200×630 OpenGraph Call Receipt PNG cards for deep links
   ├─ /api/push-prices       keeps on-chain Pyth fresh while the app is open
   ├─ /api/keeper            every 5 min (GitHub Actions): TP/SL, resolutions, sports/World/Polymarket/Panta mirrors
   ├─ /api/spot, /api/phoenix, /api/candles, /api/history   edge-cached live Pyth prices, Phoenix marks, Coinbase candles, CLOB history
   └─ /admin + /api/admin/*  Medium-style operator studio, fee telemetry, Send USDC, all-markets control & community review queue
```

Details: [docs/architecture.md](docs/architecture.md).

## Devnet deployments

| Program / account | Address |
| --- | --- |
| `flick_perps` | `Dx3TxSdKjXDdBHoizKcLd68WipozJJjZmG6rzmVHe4Rn` |
| `flick_resolver` | `8Vy8RbpiB43MSSsg38ekXz9FH7GnaBjv5TVoMiH9UzDj` |
| `$PREDICT` pm-AMM | `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y` |
| Mock USDC mint | `8Z4XUCWgWRiqVwSERyTa6fjoWo3bTvb7nwm2oDZcNiBj` |
| Keeper authority | `BSVKTHbF1PHP3yqVYv7aL7rwczZWbgrFfrscdXrgnh9g` |

Every program change in `main` is deployed. The last upgrade (audit #8, [`34osju…MAHQR7`](https://explorer.solana.com/tx/34osjuqDz7QAsWYThtBE3djSHNnWbreoGMwoyFAXQpKBpmry8hhdtCD834MjAVm5ZuFPW6dUhJ1UTbgeNJMAHQR7?cluster=devnet)) was checked on 2026-12-07: the live `flick_perps` program data matches the build byte for byte. On-chain proofs of every flow: [docs/hackathon.md](docs/hackathon.md).

## Run it

```bash
git clone https://github.com/devIykee/flick.git && cd flick
pnpm install && cp .env.example apps/web/.env.local   # fill in the keys below
pnpm dev                                               # http://localhost:3000
```

Without any keys the app runs and shows live on-chain prices; funding new wallets needs `FAUCET_AUTHORITY_SECRET_KEY` (devnet airdrops are closed). The keys add the rest:

| Variable | Needed for |
| --- | --- |
| `NEXT_PUBLIC_SOLANA_RPC_URL` | a non-rate-limited devnet RPC (Helius is free for hackathon builders) |
| `PYTH_API_KEY` | sparklines, 24h change, live prices for all assets, price pushes, resolution |
| `KEEPER_SECRET_KEY` | the keeper wallet: price pushes, TP/SL, resolutions, new markets, `/admin` community approvals & Send USDC |
| `CRON_SECRET` | `/api/keeper` (also a GitHub Actions secret for the 5-minute schedule) |
| `ADMIN_SECRET` | `/admin` (falls back to `CRON_SECRET`) |
| `FAUCET_AUTHORITY_SECRET_KEY` | the faucet (`0.10 SOL` + `$500` mock USDC), and minting test USDC to the keeper or any wallet in `/admin` |
| `DATABASE_URL` | optional Neon Postgres (Vercel Storage → Neon): strict-unique `@username` claims, instant `/admin` approvals & persistent Studio activity (auto-migrates on first call; falls back to Solana SPL Memo when unset) |
| `WORLD_API_KEY`, `PANTA_API_KEY` | World (`world.xyz`) & Panta mirrored devnet markets and cross-venue price quotes |
| `SPORTSDB_API_KEY` | a full TheSportsDB key (defaults to the public test key) |

Full list with defaults: [`.env.example`](.env.example). Operations (keeper, markets, upgrades): [docs/upgrade.md](docs/upgrade.md).

## Tests

```bash
pnpm typecheck && pnpm build                                   # SDK + web, zero errors
cargo test --manifest-path programs/Cargo.toml                 # 26 Rust unit tests
pnpm --filter @flick/sdk test                                  # 5 SDK tests
(cd programs/flick_perps && cargo build-sbf) && pnpm --filter @flick/program-tests test   # 10 LiteSVM tests on the built .so
```

The web app is also checked with Playwright at 390x844: gestures, sheets, onboarding, failed-trade toasts, skip tint and the passkey flow (virtual authenticator). Screenshots with greyscale twins are in [docs/ui.md](docs/ui.md#screenshots).

## Repo layout

- `apps/web`: the PWA, API routes, keeper jobs and admin panel
- `programs/flick_perps`, `programs/flick_resolver`: Anchor programs
- `packages/sdk` (`@flick/sdk`): browser-safe client for both programs, pm-AMM and Pyth
- `packages/program-tests`: LiteSVM integration tests and operator scripts (`create-markets.ts`, `init-risk-accounts.ts`, `resolve-at-expiry.ts`)
- `.github/workflows/keeper.yml`: calls the keeper every 5 minutes

## Honest status

- Devnet only, test USDC. No external audit; **17 internal security & quality audit passes (48 findings fixed)** plus a system-wide performance optimization pass ([docs/security.md](docs/security.md), [CHANGELOG.md](CHANGELOG.md)).
- Price markets settle trustlessly via Pyth (`flick_resolver`); sports and mirrored World / Polymarket / Panta markets are settled by flick's keeper from the official / upstream result; user-created custom question markets (Mode B) are settled by their creator wallet and reviewed in `/admin` before joining the public feed.
- Phoenix mainnet mark price is shown as a read-only reference; World, Polymarket, and Panta are mirrored onto flick's devnet `$PREDICT` pm-AMM pools (no mainnet order routing).
- Tested on Android Chrome and desktop browsers; not yet tested on a physical iPhone.

## Documentation

- [Architecture](docs/architecture.md)
- [Hackathon partners and data sources](docs/partners.md)
- [Design notes and research](docs/design-notes.md)
- [UI specification, additions and screenshots](docs/ui.md)
- [Anchor programs reference](docs/programs.md)
- [SDK reference](docs/sdk.md)
- [Build & integration spec](docs/build-spec.md)
- [Security, threat model & audit log](docs/security.md)
- [Program upgrade & operations runbook](docs/upgrade.md)
- [Demo walkthrough](docs/demo.md)
- [Hackathon disclosures & live devnet proofs](docs/hackathon.md)
- [Changelog](CHANGELOG.md)
