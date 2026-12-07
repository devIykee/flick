# flick

Swipe to trade perpetuals and prediction markets on Solana. One card, one decision, one flick.

Swipe right to go long or bet yes, left to go short or bet no, up to skip. Every swipe is a real Solana devnet transaction, signed silently by an embedded wallet that a passkey can restore on any device.

- **Live app:** https://flickperps.vercel.app (Solana devnet, test funds only)
- **Built for:** Solana Foundation **Perps and Prediction Markets** hackathon, Dec 2026. Partners and how each is used: [docs/partners.md](docs/partners.md)

## Why it exists

Trading apps make people learn order books, leverage menus and wallet pop-ups before their first trade. flick puts one market on one card with the numbers that matter, and makes the trade a gesture. Under the card are real on-chain markets: a shared-pool perps engine and the `$PREDICT` pm-AMM. Price markets settle from Pyth with no admin key.

## What you can do

- **Perps on SOL, BTC, ETH** (`flick_perps`): 2–10x, live on-chain Pyth price, liquidation and fees shown before you trade, partial close, take-profit and stop-loss. Long and short are netted per market. Tap **Chart** (or the middle of any card) for candles or a line (5m–1d), live on-chain holders with PnL, recent trades, on-chain takes, market numbers, and Phoenix's price.
- **Prediction markets** (`$PREDICT` pm-AMM):
  - **Create your own markets (`+` in the top bar):**
    - **Price Target (Mode A — Trustless Pyth):** pick any listed Pyth asset, strike, duration, and USDC seed liquidity; preview Black-Scholes opening odds (`Φ(d₂)` via `/api/propose-terms`) and launch permissionlessly through `flick_resolver::create_pyth_market` directly onto the public feed with zero admin key.
    - **Custom Question (Mode B — Earn 1% Creator Fees):** pose any Yes/No question directly on `$PREDICT` pm-AMM with your wallet as authority (earning half of the 2% swap fee natively via `creator_usdc` and settling Yes/No after expiry). Tradable immediately via your share link (`/?card=prediction-<pda>`) and reviewed in `/admin` for eligibility (stored on-chain via keeper-signed SPL Memo v2) before joining the global public feed.
  - Crypto price questions on seven Pyth assets ("will SOL be above $62 by monday 6pm UTC?"). Strikes sit at spot, opening odds come from realized volatility, and settlement is trustless from Pyth at the expiry second.
  - Football, NBA, NFL and NHL matches ("will Arsenal beat Real Madrid?") with team badges, the latest official highlights playing behind the card, and where to watch. flick's keeper settles these from the final score; the card says so.
  - Weather, culture, tech, science, economy, politics and tennis questions mirrored from Polymarket or Panta at their price and settled from their result.
  - The same question's price on Polymarket, World and Panta beside flick's, with a "gap" flag when buying YES on one and NO on another costs under $0.97.
- **Apple-grade visual craft & intuitive UX:** native SF Pro optical typography, 4-tier luminance elevation, concentric radii, smooth Bezier Apple Stocks sparklines with area fill and live endpoint beacon, Liquid Glass top bar (`+` Create Market, live USDC balance → Wallet, Positions count — with Leaderboard & Settings tucked cleanly in the Positions sheet's bottom-right bar), unified thumb-zone Action Dock (`Short · Skip · Long` / `No · Skip · Yes` with live cents) alongside 120fps swipe physics, sliding `layoutId` segmented controls, Apple Titanium matte wallet card, and floating Dynamic Island-style glass pill toasts.
- **Research-grounded social trading (zero external DB):**
  - **Deep-linked Call Receipts (`/api/og`):** share any market or open position as a dynamic `1200×630` OpenGraph PNG card (`/?card=<id>&side=...&ref=...`) that opens directly on the shared card.
  - **In-app Trader Sheet (`/api/trader`):** tap any wallet in Holders, Feed, Takes, or Leaderboard to view their full open book (winners & losers), average leverage, open ROI, and Bayesian-shrunk Brier score; **private Follow** (zero public follower counts) and anti-herd **Mirror / Fade** opening `SizeSheet` at your own size & leverage.
  - **100% On-Chain Skin-in-the-Game Takes:** active holders post 140-character theses directly to Solana via SPL Memo v2 (`MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr`), tagged with live verified position status.
  - **Skill-first Leaderboard (`/api/leaderboard`):** Forecasters ranked by Bayesian-shrunk Brier Score (`m = 3`) and Perp Traders by leverage-adjusted open ROI — never follower count or raw `$` PnL.
  - **Blind Mode + Crowd Contrast:** hide crowd sentiment before swiping (`Settings → Trading → Blind Mode`), then see post-swipe crowd contrast (`"faded 68% short"` / `"with 72% crowd"`) on confirmed toasts.
- **A feed that does not loop:** cards are ranked each round by what you have not seen, what moved since you looked, what closes soon and what you hold, with variety between assets. New markets appear on their own: the keeper creates rolling price markets, sports fixtures, and Polymarket / Panta mirrors.
- **Wallet without a wallet app:** an embedded devnet wallet with a framed QR code to receive, passkey creation on the Apple Welcome screen (WebAuthn PRF) that restores the same wallet on any device, one-tap faucet (`0.10 SOL` + `$500` mock USDC), key export to Solflare, and recent activity with explorer links.
- **Settings:** five grouped pages (appearance, trading, network & status, learn, about & data): default size and leverage, transaction speed (priority fee), prediction slippage, blind mode, haptics, five themes, tutorial replay, and network / oracle status.
- **Operators:** `/admin` shows keeper, oracle, pool, insurance, every market, and the **Community Markets eligibility review queue** (on-chain SPL Memo **Approve / Hide**), plus creates, funds, and resolves markets.

## How it works

```
apps/web (Next.js PWA) ──signs──▶ Solana devnet
   │                               ├─ flick_perps      shared-pool perps (Pyth ≤30 s, conf-band fills, vol-scaled OI caps, insurance)
   │                               ├─ $PREDICT pm-AMM  prediction pools (dynamic pm-AMM + user-created custom markets)
   │                               ├─ flick_resolver   creates Pyth-settled pm-AMM markets, resolves at the expiry second
   │                               └─ SPL Memo v2      on-chain skin-in-the-game takes + keeper-signed community approvals (zero DB)
   ├─ /api/feed              inventory: perps + markets + approved community cards (plus ?include=<pda> direct preview)
   ├─ /api/propose-terms     public Black-Scholes Φ(d₂) opening-odds preview for user-created Pyth price markets
   ├─ /api/stats             verifiable on-chain $PREDICT pm-AMM & flick_perps traction metrics
   ├─ /api/market            live on-chain holders, decoded trade feed, and SPL Memo takes per market
   ├─ /api/trader            in-app trader open book, ROI, avg leverage & Bayesian-shrunk Brier calibration
   ├─ /api/leaderboard       skill-first Forecasters (Brier) and Perp Traders (leverage-adjusted ROI)
   ├─ /api/og                dynamic 1200×630 OpenGraph Call Receipt PNG cards for deep links
   ├─ /api/push-prices       keeps on-chain Pyth fresh while the app is open
   ├─ /api/keeper            every 5 min (GitHub Actions): TP/SL, resolutions, sports/mirror results, new markets
   ├─ /api/spot, /api/phoenix, /api/candles, /api/history   live Pyth prices, Phoenix marks, Coinbase candles, CLOB history
   └─ /admin + /api/admin/*  operator panel + community market eligibility moderation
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
| `KEEPER_SECRET_KEY` | the keeper wallet: price pushes, TP/SL, resolutions, new markets |
| `CRON_SECRET` | `/api/keeper` (also a GitHub Actions secret for the 5-minute schedule) |
| `ADMIN_SECRET` | `/admin` (falls back to `CRON_SECRET`) |
| `FAUCET_AUTHORITY_SECRET_KEY` | the faucet, and minting test USDC to the keeper |
| `WORLD_API_KEY`, `PANTA_API_KEY` | World's and Panta's prices beside flick's |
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

- Devnet only, test USDC. No external audit; ten internal audit passes, 24 findings fixed ([docs/security.md](docs/security.md)).
- Sports markets are settled by flick's keeper from TheSportsDB, not by an oracle. Price markets are trustless.
- World odds need a World API key (requested; not yet issued). Phoenix and World are shown as reference prices, not traded through.
- Not yet tested on a physical iPhone.

## Documentation

- [Architecture](docs/architecture.md)
- [Hackathon partners and data sources](docs/partners.md)
- [Design notes and research](docs/design-notes.md)
- [UI specification, additions and screenshots](docs/ui.md)
- [Anchor programs reference](docs/programs.md)
- [SDK reference](docs/sdk.md)
- [Build and integration spec](docs/build-spec.md)
- [Security, threat model and audit log](docs/security.md)
- [Operations and upgrade runbook](docs/upgrade.md)
- [Hackathon disclosures and live devnet proofs](docs/hackathon.md)
- [Demo walkthrough](docs/demo.md)
- [Changelog](CHANGELOG.md)
