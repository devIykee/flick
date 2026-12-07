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

- **vs. Order Books (CLOBs):** New long-tail or user-created markets have zero resting market makers. A single swipe or a creator seeding `$25` on pm-AMM gets instant, continuous two-sided quotes (buy YES, buy NO, and early **Sell** back to USDC) from block 1.
- **vs. Constant-Product AMMs (`x·y = k`):** Binary tokens expire to `$0` or `$1`; static CPMMs suffer catastrophic Loss-Versus-Rebalancing (LVR) as expiry approaches because variance concentrates near `T`. Dynamic pm-AMM decays liquidity with `√(T − t)` so LPs face constant expected LVR across the market's lifetime.
- **vs. LMSR & Parimutuel:** LMSR requires subsidizing an unbounded worst-case loss and is awkward for permissionless LP deposits; parimutuel locks funds until resolution with no live mid-market odds or early exit. pm-AMM gives exact Gaussian probability pricing (`Φ((y − x) / L_eff)`), instant early **Sell** (`yesToUsdc` / `noToUsdc`), and a native **2% swap fee split 50/50** between the protocol and the market creator (`market.authority`) — directly incentivizing creators to pose great questions and bring traders.

## What you can do

- **Perps on SOL, BTC, ETH** (`flick_perps`): 2–10x, live on-chain Pyth price, liquidation and fees shown before you trade, partial close, take-profit and stop-loss. Long and short are netted per market. Tap the card body (`›`) for smooth Apple Stocks line or candlestick charts (5m–1d), live on-chain holders with PnL, recent trades, on-chain takes, market numbers, and Phoenix's price.
- **Prediction markets** (`$PREDICT` pm-AMM):
  - **Create your own markets (`+` in the top bar):**
    - **Price Target (Mode A — Trustless Pyth):** pick any listed Pyth asset, strike, duration, and USDC seed liquidity; preview Black-Scholes opening odds (`Φ(d₂)` via `/api/propose-terms`) and launch permissionlessly through `flick_resolver::create_pyth_market` directly onto the public feed with zero admin key.
    - **Custom Question (Mode B — Earn 1% Creator Fees):** pose any Yes/No question directly on `$PREDICT` pm-AMM (`5_000_000_000..5_999_999_999` namespace) with your wallet as authority (earning half of the 2% swap fee natively via `creator_usdc` and settling Yes/No in-app after expiry). Tradable immediately via your share link (`/?card=prediction-<pda>`) and reviewed in `/admin` for eligibility (stored on-chain via keeper-signed SPL Memo v2) before joining the global public feed.
  - **Early Exit (Sell):** close any open prediction position before resolution by selling YES/NO shares back to the pm-AMM pool (`yesToUsdc` / `noToUsdc`) with accrued-curve slippage protection (`quoteSellMinOutputMicro`), or **Claim** `1 winning share = 1 USDC` after settlement.
  - Crypto price questions on seven Pyth assets ("will SOL be above $62 by monday 6pm UTC?"). Strikes sit at spot, opening odds come from realized volatility, and settlement is trustless from Pyth at the expiry second.
  - Football, NBA, NFL and NHL matches ("will Arsenal beat Real Madrid?") with team badges, framed control-free official highlights (`1.75×` overscan, server-verified embeddable via YouTube oEmbed), and where to watch. flick's keeper settles these from the final score; the card says so.
  - Real-world questions mirrored live from **World (`world.xyz`)**, **Polymarket**, and **Panta** at their live price and settled from their result.
  - Cross-venue comparison showing Polymarket, World, and Panta beside flick, with a "gap" flag when buying YES on one and NO on another costs under `$0.97`.
- **Safe, fast execution:**
  - **Browse first:** the feed loads immediately (edge-cached SWR + `localStorage` saved feed for ~0.6 s repeat opens); wallet setup appears only when you confirm your first trade, with `"Not Now, Keep Browsing"`.
  - **Confirmation gate + Instant mode:** by default every swipe, tap, or key raises a compact confirmation sheet showing side, size, payout/liquidation, and an optional on-chain take (submitted in the same Solana tx). Power users can switch `Settings → Trading → trade confirmation` to **instant** for one-flick execution.
- **Apple-grade visual craft & intuitive UX:** native SF Pro optical typography, 4-tier luminance elevation, concentric radii, theme-native 5-layer cards with framed 16:9 media windows and smooth Bezier Apple Stocks sparklines, Liquid Glass top bar (`+` Create Market, live USDC balance → Wallet, Positions count — with Leaderboard & Settings in Positions' bottom-right bar), unified thumb-zone Action Dock (`Short · Skip · Long` / `No · Skip · Yes` with live cents) alongside 120fps swipe physics, sliding `layoutId` segmented controls, Apple Titanium matte wallet card, and floating Dynamic Island-style glass pill toasts.
- **Research-grounded social trading (zero external DB):**
  - **100% On-Chain Usernames (`@handle`, `/api/handles`):** claim or edit a globally unique `@username` directly from Wallet via a wallet-signed SPL Memo v1 transaction (`flick:handle:v1:<handle>`) indexed under a deterministic read-only PDA (`HANDLES_INDEX_KEY`). First-come-first-served, cryptographically signer-verified, and shown across Leaderboard, TraderSheet, Takes, Holders, Community Cards, Call Receipts, and `/admin`.
  - **Deep-linked Call Receipts (`/api/og`):** share any market or open position as a dynamic `1200×630` OpenGraph PNG card (`/?card=<id>&side=...&ref=...`) that opens directly on the shared card.
  - **In-app Trader Sheet (`/api/trader`):** tap any wallet in Holders, Feed, Takes, or Leaderboard to view their full open book (winners & losers), average leverage, open ROI, and Bayesian-shrunk Brier score; **private Follow** (zero public follower counts) and anti-herd **Mirror / Fade** opening `SizeSheet` at your own size & leverage.
  - **100% On-Chain Skin-in-the-Game Takes:** trade-attached takes ride as signer-only SPL Memo v2 instructions in the trade tx; standalone holder takes use SPL Memo v1 (`Memo1Uhk...MNo`) carrying the market key read-only — zero external DB, stamped with live verified position status.
  - **Skill-first Leaderboard (`/api/leaderboard`):** Forecasters ranked by Bayesian-shrunk Brier Score (`m = 3`) and Perp Traders by leverage-adjusted open ROI — never follower count or raw `$` PnL.
  - **Blind Mode + Crowd Contrast:** hide crowd sentiment before swiping (`Settings → Trading → Blind Mode`), then see post-swipe crowd contrast (`"faded 68% short"` / `"with 72% crowd"`) on confirmed toasts.
- **A feed that does not loop:** cards are ranked each round by what you have not seen, what moved since you looked, what closes soon and what you hold, with variety between assets. Refreshes arrive every 30 s and slot new cards smoothly a few cards ahead.
- **Wallet without a wallet app:** an embedded devnet wallet with on-chain `@username` claiming, framed QR code to receive, passkey creation (WebAuthn PRF) that restores the same wallet on any device, one-tap faucet (`0.10 SOL` + `$500` mock USDC), key export to Solflare, and recent activity with explorer links.
- **Settings:** five grouped pages (appearance, trading, network & status, learn, about & data): default size and leverage, trade confirmation (confirm / instant), transaction speed (priority fee), prediction slippage, blind mode, haptics, five themes, tutorial replay, and network / oracle status.
- **Operators:** `/admin` is a Medium-inspired editorial studio (`Overview`, `Review Queue`, `All Markets`, `Create Market`, `Activity`) with live trading-fee & revenue telemetry (keeper 1% pm-AMM creator fees, resolver PDA accrual, perps pool fees), unified searchable control over every market (manual `Settle YES / NO` override for expired keeper markets, `+$100` liquidity, `Preview Card ↗`), and the **Community Markets Eligibility Review Queue** (on-chain SPL Memo **Approve / Hide**).

## How it works

```
apps/web (Next.js PWA) ──signs──▶ Solana devnet
   │                               ├─ flick_perps      shared-pool perps (Pyth ≤30 s, conf-band fills, vol-scaled OI caps, insurance)
   │                               ├─ $PREDICT pm-AMM  prediction pools (dynamic pm-AMM + early Sell + user custom markets)
   │                               ├─ flick_resolver   creates Pyth-settled pm-AMM markets, resolves at the expiry second
   │                               └─ SPL Memo v1/v2   on-chain @usernames + skin-in-the-game takes + keeper-signed approvals (zero DB)
   ├─ /api/feed              SWR edge-cached inventory (s-maxage=20) + approved community cards (+ ?include=<pda> direct preview)
   ├─ /api/propose-terms     public Black-Scholes Φ(d₂) opening-odds preview for user-created Pyth price markets
   ├─ /api/stats             verifiable on-chain $PREDICT pm-AMM & flick_perps traction metrics
   ├─ /api/handles           global first-come-first-served on-chain @username registry (SPL Memo v1, signer-verified)
   ├─ /api/market            live on-chain holders, decoded trade feed, and SPL Memo takes per market
   ├─ /api/trader            in-app trader open book, ROI, avg leverage & Bayesian-shrunk Brier calibration
   ├─ /api/leaderboard       skill-first Forecasters (Brier) and Perp Traders (leverage-adjusted ROI)
   ├─ /api/og                dynamic 1200×630 OpenGraph Call Receipt PNG cards for deep links
   ├─ /api/push-prices       keeps on-chain Pyth fresh while the app is open
   ├─ /api/keeper            every 5 min (GitHub Actions): TP/SL, resolutions, sports/World/Polymarket/Panta mirrors
   ├─ /api/spot, /api/phoenix, /api/candles, /api/history   live Pyth prices, Phoenix marks, Coinbase candles, CLOB history
   └─ /admin + /api/admin/*  Medium-inspired operator studio, live fee telemetry, all-markets control & community review queue
```

Details: [docs/architecture.md](docs/architecture.md).

## Devnet deployments

| Program / account | Address |
| --- | --- |
| `flick_perps` | `Dx3TxSdKjXDdBHoizKcLd68WipozJJjZmG6rzmVHe4Rn` |
| `flick_resolver` | `8Vy8RbpiB43MSSsg38ekXz9FH7GnaBjv5TVoMiH9UzDj` |
| `$PREDICT` pm-AMM | `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y` |
| Mock USDC mint | `8Z4XUCWgWRiqVwSERyTa6fjoWo3bTvb7nwm2oDZcNiBj` |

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
| `KEEPER_SECRET_KEY` | the keeper wallet: price pushes, TP/SL, resolutions, new markets, `/admin` community approvals |
| `CRON_SECRET` | `/api/keeper` (also a GitHub Actions secret for the 5-minute schedule) |
| `ADMIN_SECRET` | `/admin` (falls back to `CRON_SECRET`) |
| `FAUCET_AUTHORITY_SECRET_KEY` | the faucet (`0.10 SOL` + `$500` mock USDC), and minting test USDC to the keeper |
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

- Devnet only, test USDC. No external audit; eleven internal audit passes, 25 findings fixed ([docs/security.md](docs/security.md)).
- Price markets settle trustlessly via Pyth (`flick_resolver`); sports and mirrored World / Polymarket / Panta markets are settled by flick's keeper from the official / upstream result; user-created custom question markets (Mode B) are settled by their creator wallet and reviewed in `/admin` before joining the public feed.
- Phoenix mainnet mark price is shown as a read-only reference; World, Polymarket, and Panta are mirrored onto flick's devnet `$PREDICT` pm-AMM pools (no mainnet order routing).
- Not yet tested on a physical iPhone.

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
