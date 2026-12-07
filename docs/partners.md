# Hackathon Partners & Data Sources

The Solana "Perps and Prediction Markets" hackathon (submissions close Tue 8 Dec 2026, 4:00pm ET; judged on "could this be a real product that people will actually use?") lists these partners. This page records what each offers, verified on 2026-12-07, and exactly how flick uses it.

| Partner | Role in the hackathon | What it offers builders | How flick uses it | Status |
| --- | --- | --- | --- | --- |
| **$PREDICT pm-AMM** (Spark) | $1,000 bounty: "Best use of the pm-AMM", judged mostly on real on-chain traction (users, trades, volume, fees) | On-chain pm-AMM, `@pm-amm/sdk`, program `GV1FMG…N16y` (devnet and mainnet). No oracle: the market creator resolves. 2% swap fee, half to the protocol and half to the market creator (`market.authority`) | Every prediction swipe is a real pm-AMM swap. Price markets are created through `flick_resolver` (trustless Pyth settlement); sports markets are created by the keeper with `initializeMarket` and settled with `resolveMarket` from the final score | Live on devnet |
| **World** (world.xyz) | Main-track judging partner | A Solana prediction market (launched in Phantom, Chainlink-resolved, sports / crypto / culture). Developer API at `api.world.xyz` (events, markets, prices, order books, trades, WebSocket) and `quote-api.world.xyz` (unsigned order transactions, submitted through `lander.world.xyz`). Mainnet only, settles in CASH. Every call needs an `x-api-key` from World's request form (2–5 days). Integrators must geo-block the US, UK and other listed countries before routing trades | Read-only: sports cards show World's odds for the same match ("world.xyz says 52%") next to the pm-AMM price (`lib/world.ts`, `worldHomeWinOdds`). No orders are routed (mainnet + geo-blocking) | Built, inert until `WORLD_API_KEY` is set; not yet verified against live responses |
| **Phoenix** (phoenix.trade) | Main-track judging partner | Solana perps order book (crypto, stocks, pre-IPO). Public API `perp-api.phoenix.trade` (markets, mark price, funding, order book, history); `@ellipsis-labs/rise` SDK. Mainnet; not available in the US | Perp cards show Phoenix's live mainnet mark price as a reference with a link to Phoenix (`/api/phoenix`, 3 s cache) | Live |
| **Solflare** | Main-track judging partner | Solana wallet | The wallet view explains how to import the flick wallet into Solflare (copy key → add wallet → import private key → devnet). A full "connect Solflare" would require changing `WalletProvider.tsx`, which the lead asked us not to touch | Live |
| **Helius** | Free RPC (1 month Developer plan) | Devnet / mainnet RPC, 50 rps | Recommended `NEXT_PUBLIC_SOLANA_RPC_URL`; public devnet RPC rate-limits (429) | Owner to claim and set |
| **OrbitFlare** | Free RPC (1 week Developer plan) | RPC + WebSocket | Alternative RPC | Not used |

## Data sources

| Data | Source | Where | Notes |
| --- | --- | --- | --- |
| Perp execution and settlement prices | Pyth sponsored `PriceUpdateV2` accounts (on-chain) | `flick_perps`, client `useLivePrices` | Kept under 30 s by `/api/push-prices` |
| History, spot for 7 assets, prediction resolution | Pyth Hermes (`PYTH_API_KEY`) | `lib/pyth-history.ts`, `/api/spot`, keeper | Our key is entitled to SOL, BTC, ETH, PYTH, DOGE, XRP, HYPE; JUP, WIF, SUI, JTO return "Not entitled" |
| Prediction prices | pm-AMM reserves (on-chain) | `/api/feed` | Accrued-curve probability |
| Football / NBA fixtures, scores, badges, highlights, TV listings | TheSportsDB (`SPORTSDB_API_KEY`, default public test key `123`) | `lib/sports.ts` | Free tier returns ~1 fixture per league / club request; we query 9 leagues and 12 clubs |
| Highlight video | YouTube embeds of the video TheSportsDB links for each team's latest match | `components/event-media.tsx` | Embedded with YouTube's player (`youtube-nocookie.com`), muted, top card only |
| Other venues' odds and prices | World API, Phoenix API | `lib/world.ts`, `/api/phoenix` | Reference only; trading stays on flick's devnet markets |

## Fees on flick's markets

- Perps: the 0.10% fee stays in the pool (80% to LPs, 20% to insurance); the program has no withdrawal instruction, so no wallet can take it out.
- Predictions: pm-AMM pays half of its 2% fee to the market's authority. Sports markets and anything created from `/admin` or by the keeper pay the keeper wallet. For `flick_resolver` markets the authority is the resolver's keyless PDA, so that half accrues to an account no key controls (not yet confirmed on-chain).

## Why the split between trustless and keeper-settled markets

Price markets settle in `flick_resolver` from a Wormhole-verified Pyth update at the expiry second: nobody can choose the outcome. No oracle on Solana devnet publishes football results, so sports markets are created with the keeper as pm-AMM authority and settled from TheSportsDB's final score (`resolveSportsMarkets`). Every sports card says so ("settles by flick's keeper from the final score"). World resolves its own sports markets through Chainlink; once a World key is available, World's result can be required to agree before the keeper settles.
