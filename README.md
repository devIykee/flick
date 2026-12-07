# flick

Swipe to trade perpetuals and prediction markets on Solana. One card, one decision, one flick.

Swipe right to go long or bet yes, left to go short or bet no, up to skip. Every swipe is a real Solana devnet transaction, signed silently by an embedded wallet that a passkey can restore on any device.

- **Live app:** https://flick-lovat.vercel.app (Solana devnet, test funds only)
- **Built for:** Solana Foundation **Perps and Prediction Markets** hackathon, Dec 2026. Partners and how each is used: [docs/partners.md](docs/partners.md)

## Why it exists

Trading apps make people learn order books, leverage menus and wallet pop-ups before their first trade. flick puts one market on one card with the numbers that matter, and makes the trade a gesture. Under the card are real on-chain markets: a shared-pool perps engine and the `$PREDICT` pm-AMM. Price markets settle from Pyth with no admin key.

## What you can do

- **Perps on SOL, BTC, ETH** (`flick_perps`): 2–10x, live on-chain Pyth price, liquidation and fees shown before you trade, partial close, take-profit and stop-loss. Long and short are netted per market. Tap a card's chart for a trading view: candles or a line (5m–1d), who holds the market (open positions on chain, with live PnL), a feed of recent trades, the market's numbers and Phoenix's price.
- **Prediction markets** (`$PREDICT` pm-AMM):
  - Crypto price questions on seven Pyth assets ("will SOL be above $62 by monday 6pm UTC?"). Strikes sit at spot, opening odds come from realized volatility, and settlement is trustless from Pyth at the expiry second.
  - Football, NBA, NFL and NHL matches ("will Arsenal beat Real Madrid?") with team badges, the latest official highlights playing behind the card, and where to watch. flick's keeper settles these from the final score; the card says so.
  - Weather, culture, tech, science, economy, politics and tennis questions mirrored from Polymarket at its price and settled from its result.
  - The same question's price on Polymarket, World and Panta beside flick's, with a "price gap" flag when buying YES on one and NO on another costs under $0.97.
- **Every card is a picture:** the coin's real logo on its brand colour, the match highlights, or the source market's photo, with the text kept legible on top. Tap the middle of any card for its trading view: chart, holders, live trade feed, details, and buttons to trade.
- **A feed that does not loop:** cards are ranked each round by what you have not seen, what moved since you looked, what closes soon and what you hold, with variety between assets. New markets appear on their own: the keeper creates rolling price markets and fixture markets.
- **Wallet without a wallet app:** an embedded devnet wallet with a QR code to receive, passkey creation on first visit (WebAuthn PRF) that restores the same wallet on any device, one-tap faucet, key export to Solflare, and recent activity with explorer links.
- **Settings:** five grouped pages (appearance, trading, network & status, learn, about & data): default size and leverage, transaction speed (priority fee), prediction slippage, haptics, five themes, tutorial replay, and network / oracle status.
- **Operators:** `/admin` shows keeper, oracle, pool, insurance and every market, and creates, funds and resolves markets.

## How it works

```
apps/web (Next.js PWA) ──signs──▶ Solana devnet
   │                               ├─ flick_perps      shared-pool perps (Pyth ≤30 s, conf-band fills, vol-scaled OI caps, insurance)
   │                               ├─ $PREDICT pm-AMM  prediction pools (dynamic pm-AMM)
   │                               └─ flick_resolver   creates Pyth-settled pm-AMM markets, resolves at the expiry second
   ├─ /api/feed       inventory: perps + markets + stats (on-chain), history (Pyth Hermes), fixtures (TheSportsDB)
   ├─ /api/push-prices keeps on-chain Pyth fresh while the app is open
   ├─ /api/keeper     every 5 min (GitHub Actions): TP/SL, resolutions, sports results, new markets
   ├─ /api/spot, /api/phoenix   live Pyth prices for 7 assets, Phoenix mainnet marks
   └─ /admin + /api/admin/*     operator panel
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

- Devnet only, test USDC. No external audit; nine internal audit passes, 23 findings fixed ([docs/security.md](docs/security.md)).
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
