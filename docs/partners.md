# Hackathon Partners & Data Sources

The Solana "Perps and Prediction Markets" hackathon (submissions close Tue 8 Dec 2026, 4:00pm ET; judged on "could this be a real product that people will actually use?") lists these partners. This page records what each offers, verified on 2026-12-07, and exactly how flick uses it.

| Partner | Role in the hackathon | What it offers builders | How flick uses it | Status |
| --- | --- | --- | --- | --- |
| **$PREDICT pm-AMM** (Spark) | $1,000 bounty: "Best use of the pm-AMM", judged mostly on real on-chain traction (users, trades, volume, fees) | On-chain pm-AMM, `@pm-amm/sdk`, program `GV1FMG…N16y` (devnet and mainnet). No oracle: the market creator resolves. 2% swap fee, half to the protocol and half to the market creator (`market.authority`) | Core prediction engine: every YES/NO swipe (`usdcToYes` / `usdcToNo`) and early position **Sell** (`yesToUsdc` / `noToUsdc`) is a real pm-AMM swap. Supports keeper/resolver price markets, sports, World/Polymarket/Panta mirrors, AND user-created markets via `+` (Mode A trustless Pyth + Mode B creator-owned custom questions earning 1% creator fees natively). Live on-chain telemetry exposed at `/api/stats` | Live on devnet (99 Flick markets, 78 active, 14 resolved) |
| **World** (world.xyz) | Main-track judging partner | A Solana prediction market (launched in Phantom, Chainlink-resolved, sports / crypto / culture). Developer API at `api.world.xyz` (events, markets, prices, order books, trades, WebSocket) and `quote-api.world.xyz`. Mainnet only, settles in CASH; requires `x-api-key` | Live: active World markets are mirrored as tradable devnet pm-AMM markets (`6_000_000_000+` namespace) at World's mid price (`yesBid`/`yesAsk`) and settled from `yesRedemptionValue`, cached slimmed in memory for 5 min (`lib/external-markets.ts`). Sports cards also match the home-team World market for live price comparison and opening odds (`lib/venues.ts`). No mainnet orders are routed | Live on devnet (`WORLD_API_KEY` active) |
| **Phoenix** (phoenix.trade) | Main-track judging partner | Solana perps order book (crypto, stocks, pre-IPO). Public API `perp-api.phoenix.trade` (markets, mark price, funding, order book, history); `@ellipsis-labs/rise` SDK. Mainnet; not available in the US | Perp cards and `MarketSheet` show Phoenix's live mainnet mark price as a reference with a link to Phoenix (`/api/phoenix`, 3 s cache) | Live |
| **Panta** (panta.market) | Data source (not a hackathon partner) | Prediction market API at `live-api.panta.market/api/v1` (markets by category, market detail, prices). Self-serve key (`X-Api-Key`). Requires a "Powered by Panta" credit where its data shows | Live: Panta's open markets across `{ categories }` are mirrored as tradable devnet pm-AMM markets (`8_000_000_000+` namespace) at Panta's price and settled from `resolution-summary`. Panta's price also appears beside other venues and counts toward price gaps. Cards and sheets display `"Powered by Panta"` | Live on devnet (`PANTA_API_KEY` active) |
| **Polymarket** | Data source (not a hackathon partner) | Public Gamma API (`gamma-api.polymarket.com`): events by tag, markets, search; no key | Live: weather, culture, tech, science, economy, politics, NFL and tennis questions are mirrored as devnet pm-AMM markets (`9_000_000_000+` namespace) at Polymarket's price and settled from Polymarket's result; CLOB 7-day history powers `PredictionSheet` charts (`/api/history`). Sports cards also show Polymarket's home-win odds | Live on devnet |
| **Solflare** | Main-track judging partner | Solana wallet | The wallet view explains how to import the flick wallet into Solflare (copy key → add wallet → import private key → devnet). Embedded keypair / WebAuthn passkey handles silent zero-popup swipes | Live |
| **Helius** | Free RPC (1 month Developer plan) | Devnet / mainnet RPC, 50 rps | Configured via `NEXT_PUBLIC_SOLANA_RPC_URL` on production for reliable devnet reads/writes | Live |
| **OrbitFlare** | Free RPC (1 week Developer plan) | RPC + WebSocket | Alternative RPC | Not used |

## Data sources

| Data | Source | Where | Notes |
| --- | --- | --- | --- |
| Perp execution and settlement prices | Pyth sponsored `PriceUpdateV2` accounts (on-chain) | `flick_perps`, client `useLivePrices` | Kept under 30 s by `/api/push-prices` |
| History, spot for 7 assets, prediction resolution & Mode A previews | Pyth Hermes (`PYTH_API_KEY`) | `lib/pyth-history.ts`, `/api/spot`, `/api/propose-terms`, keeper | Entitled to SOL, BTC, ETH, PYTH, DOGE, XRP, HYPE |
| Prediction prices | pm-AMM reserves (on-chain) | `/api/feed` (SWR edge-cached) | Accrued-curve probability `Φ((y − x) / L_eff)` |
| Football / NBA / NFL / NHL fixtures, scores, badges, highlights, TV listings | TheSportsDB (`SPORTSDB_API_KEY`, default public test key `123`) | `lib/sports.ts` | 11 leagues and 12 clubs; markets open at Polymarket (else World) home-win price |
| Highlight video | YouTube embeds of the video TheSportsDB links for each team's latest match | `components/card-backdrop.tsx` | Framed 16:9 (`18px`-radius) `youtube.com/embed` player, control-free (`1.75×` overscan crop), muted, top card only; server-side oEmbed skips non-embeddable videos |
| Other venues' prices for the same question | Polymarket (public), World (`WORLD_API_KEY`), Panta (`PANTA_API_KEY`) | `lib/venues.ts` | Reference only; trading stays on flick's devnet markets |
| Real-world questions (weather, culture, tech, science, economy, politics, NFL, tennis) | Polymarket Gamma | `lib/external-markets.ts`, keeper | Mirrored at Polymarket's price (`9e9` ids); settled from Polymarket's result |
| World's markets (most traded active events) | World (`WORLD_API_KEY`) | `lib/external-markets.ts`, keeper | Mirrored at World's mid price (`6e9` ids, 5 min in-memory cache); settled from `yesRedemptionValue` |
| Panta's markets (every category from `GET /categories/`) | Panta (`PANTA_API_KEY`) | `lib/external-markets.ts`, keeper | Mirrored at Panta's price (`8e9` ids); settled from `GET /markets/{id}/resolution-summary/` `outcome` |
| Candles in the market view, fallback sparklines | Coinbase public candles (no key) | `/api/candles`, `/api/feed` | Display only; execution uses Pyth |
| Phoenix mark price | Phoenix API | `/api/phoenix` | Market view and perp cards |

## Logos

The coin logos (SOL, BTC, ETH, PYTH, DOGE, XRP, HYPE, USDC) come from CoinGecko's public API. The venue icons (Polymarket, Phoenix, World, Panta) come from each venue's own site. All are bundled in `apps/web/public/logos/` and used only to identify the asset or venue next to its own data. World cards credit World, Polymarket cards credit Polymarket, and Panta's mark appears with the exact words `"Powered by Panta"`, as its terms require.

## Fees on flick's markets

- **Perps:** the 0.10% fee stays in the pool (80% to LPs, 20% to `Insurance`); the program has no withdrawal instruction, so no wallet can take it out.
- **Predictions:** `$PREDICT` pm-AMM charges a 2% USDC-leg swap fee split 50/50 between `PROTOCOL_DAO` (1%) and `market.authority`'s `creator_usdc` ATA (1%):
  - **User Custom Questions (Mode B):** `market.authority` is the user's own wallet, so creators earn **1% of every swap natively on-chain**.
  - **Trustless Pyth Markets (Mode A):** `market.authority` is `flick_resolver`'s keyless 0-byte PDA (`creator_usdc` ATA initialized atomically on user creation and by `ensureCreatorFeeAccounts` — verified live on devnet).
  - **Sports & Mirrored Markets:** `market.authority` is the keeper wallet.

## Price gaps between venues

The same question often trades at different prices on different venues. When buying YES on the cheapest venue and NO on the dearest costs at least 3¢ less than the $1 one of them pays, the sheet flags the gap naming both venues. Mid prices leave out spreads and fees (2% on flick's pm-AMM, ~2% on Panta), and flick trades on devnet while the others are mainnet, so this is shown as information rather than executable arbitrage.

## Why the split between trustless, keeper-settled, and creator-settled markets

- **Trustless Pyth (Price Targets — Mode A & rolling keeper markets):** settle in `flick_resolver` from a Wormhole-verified Pyth update in `[expiry, expiry + 2s]`; zero human key can alter the outcome.
- **Keeper-settled (Sports, World, Polymarket, Panta mirrors):** no oracle on Solana devnet publishes sports scores or general-event results, so the keeper mirrors them and settles from the official score / upstream resolution (`resolveSportsMarkets` / `resolveMirrorMarkets`). Every card and sheet discloses the settlement source.
- **Creator-settled (Custom Questions — Mode B):** any user can launch a custom question and earn 1% creator fees on `$PREDICT` pm-AMM; the creator resolves YES/NO after close, and `/admin` reviews eligibility via on-chain SPL Memo v2 before the question joins the public feed (direct share links work immediately).
