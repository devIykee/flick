# Demo Reproduction Guide (Solana Devnet)

## Prerequisites

- Node.js 22+, `pnpm` 10+
- Rust & Cargo (for running Anchor unit tests)
- No browser wallet extension required (the app auto-generates a persistent Solana devnet wallet on mount)

## Run Locally (Under 5 Commands)

```bash
git clone https://github.com/devIykee/flick.git && cd flick
pnpm install && cp .env.example apps/web/.env.local
pnpm --filter @flick/sdk test && cargo test --manifest-path programs/Cargo.toml
pnpm dev
```

### Program integration tests (optional)

Needs the Solana toolchain (`cargo build-sbf`, Agave 4.x):

```bash
(cd programs/flick_perps && cargo build-sbf) && pnpm --filter @flick/program-tests test
```

Runs 10 LiteSVM tests against the built `flick_perps.so`: position add and flip, partial close, take-profit execution with keeper reward, stale-order protection, a same-second close and reopen not inheriting the old TP/SL, liquidation closing the order, insurance covering a gap, the volatility-scaled cap, and the updated SDK against the binary dumped from devnet.

`pnpm dev` builds `@flick/sdk` and starts `apps/web` at `http://localhost:3000`. Next.js reads env from `apps/web/.env.local`, not the repo root. See the README's variable table: `PYTH_API_KEY` adds history, all seven assets and price pushes; `KEEPER_SECRET_KEY` and `CRON_SECRET` run the keeper; `FAUCET_AUTHORITY_SECRET_KEY` funds new wallets. `pnpm build` and `pnpm typecheck` at the root cover the SDK and the web app.

## End-to-End Devnet Walkthrough

1. **Browse first & passkey / key wallet:** open the app (https://flickperps.vercel.app or `http://localhost:3000`). Browse straight away; when you confirm a trade or tap `+`, setup offers `Continue with Passkey` (Face ID / Touch ID + automatic `0.10 SOL` and `$500` mock USDC, with two-step `Finish Passkey Setup` recovery on Android/iOS), `Sign In with Existing Passkey`, `Import Private Key`, or `Continue without passkey`.
2. **Swipe or tap to trade:** on any card, swipe right for Long/Yes, left for Short/No, up to Skip — or tap the thumb-zone **Action Dock** (`Short · Skip · Long` / `No · Skip · Yes` with live cents) directly beneath the card.
3. **Size & Leverage:** tap the `$10 · 5x ⌄` pill (or long-press the card) for sliding segmented pickers, 2-up Key Impact cards (Position Size & Liquidation, or Est. Shares & Payout), and full details. Confirmed floating pill toasts include post-swipe crowd contrast (`"· faded 68% short"`) and a `view tx` explorer link.
4. **Create a Market (`+` in the Top Bar):** tap the circular **`+`** button next to your balance to launch a `$PREDICT` pm-AMM market with `$50 · $100 · $250` presets (or custom `$10–$10,000`) in either **Price Target** mode (trustless Pyth settlement with live Black-Scholes `Φ(d₂)` preview, instant public feed) or **Custom Question** mode (creator-owned market earning 1% of every trade natively via `creator_usdc`, tradable immediately via direct share link and reviewed in `/admin` before joining the public feed).
5. **Chart, Holders & On-Chain Takes:** tap the middle of any card for smooth line/candle charts, Holders with live PnL, decoded trade Feed, and 100% on-chain SPL Memo **Takes** (active holders can post a 140-char thesis stored on Solana with zero external DB).
6. **Trader Profile, Private Follow & Mirror / Fade:** tap any wallet or `@username` in Holders, Feed, Takes, or Leaderboard to open `TraderSheet` — see their transparent open book (winners & losers), average leverage, open ROI, and Bayesian-shrunk Brier score; toggle private `Follow` or tap `Mirror` / `Fade` to open `SizeSheet` at your own size & leverage.
7. **Price, Sports & World Predictions:** price questions show live spot vs strike with a smooth Bezier sparkline and strike pill; sports cards play muted official highlights; Polymarket, World & Panta questions show cross-venue gaps.
8. **Unified Top Bar & Editorial Hub:** tap your live `$USDC` balance pill (which also displays your open-position badge) to open the `Positions · Wallet · Settings` hub with a header **`Leaders`** pill: **Positions** (Portfolio Value, Open PnL, partial close, TP/SL, prediction early **Sell**, **Claim**, and **Share Call Receipt** `/api/og` PNG card), **Wallet** (`@username` claiming, framed QR, passkey setup, Import/Export Private Key, recent activity), **Settings** (**Blind Mode**, **Instant Mode**, and **7 themes** defaulting to Medium), and **Leaders** (Forecasters by Bayesian Brier, Perp Traders by leverage-adjusted ROI).
9. **Operators:** `/admin` (Medium-style Writing & Partner Studio, locked by `ADMIN_SECRET`, zero-flash Light/Dark mode): live fee telemetry & interactive category liquidity chart, **1-click Copy Keeper Address** (with live SOL balance), **Send USDC** to any wallet or `@username` (`From Keeper` transfer or `Mint Devnet`), **Community Markets Review Queue** (permanent SPL Memo v1 + `APPROVALS_INDEX_KEY` + Neon Postgres **Approve / Hide**), push prices, run keeper, create markets, add liquidity, and manual settlement override; plus `GET /api/stats` for verifiable `$PREDICT` pm-AMM traction numbers.

## Demo Video Script (≈ 2:50)

Record the phone screen (or Chrome device mode at 390×844) on https://flickperps.vercel.app, with voice over. The judging question is "could this be a real product that people will actually use?", so every scene shows a real devnet transaction or real data, never a mock.

### Before recording

- [ ] Keeper wallet funded (≥ 0.5 SOL; copy address in 1 click from `/admin` Overview) and the app opened a few minutes earlier, so background keeper rounds have created sports and World / Polymarket / Panta markets. Check `/admin` → run keeper if the feed has only price cards.
- [ ] A fresh browser profile (to show browse-first and wallet setup on the first trade), plus a second profile that already holds a position (for the positions & on-chain takes scene).
- [ ] Phone on Do Not Disturb, brightness up, notifications off. Sound on: the highlights play muted, so the voice is the only audio.

### Shot list

| Time | On screen | Voice over |
| --- | --- | --- |
| 0:00–0:12 | The feed scrolling: SOL card with smooth Bezier sparkline, a football match with highlights playing, a World/Polymarket question with its photo. | "This is flick. Perps and prediction markets on Solana, stripped down to one card, one call, one flick." |
| 0:12–0:28 | Fresh profile: the feed opens straight away (no sign-up). Swipe right on a card → the confirm sheet says **set up wallet to trade** → **Continue with Passkey** → Face ID / fingerprint → `$500` lands in the top bar pill. | "No sign-up wall: anyone can browse. When you want to trade, one tap creates a passkey wallet funded with devnet USDC — or you can import an existing key." |
| 0:28–0:48 | SOL perp card. Swipe right → the card springs back and the confirm sheet shows "long SOL · $10 × 5x", the position size and liquidation price. Type a take ("ETF flows say up") → **confirm long** → the card flies out → **confirmed** pill with `view tx`. | "See SOL moving? Swipe right to go long. Swiping is fast, but nothing leaves your wallet until you confirm: you see your liquidation price first, and you can drop your take. The trade and the take land in one Solana transaction." |
| 0:48–1:15 | Tap the SOL card body (`›`) → smooth line/candle chart, **Holders** with `@usernames` & live PnL, **Takes** (post an on-chain SPL Memo thesis as a verified holder), then tap a trader → `TraderSheet` with open book & **Mirror / Fade**. | "Tap any card for clean charts, live on-chain holders, and skin-in-the-game takes written directly to Solana Memo. Tap any trader to inspect their full open book and Mirror or Fade at your own size." |
| 1:15–1:35 | Price prediction card: "will ETH be above $1,450 by Friday?" Tap **Yes 48¢** → confirm sheet shows "pays $20.83 if yes · you can lose $10" → **confirm yes** → trustless Pyth settlement note. | "Predictions run on the `$PREDICT` pm-AMM. At expiry, our resolver settles directly from Pyth with zero admin key — or you can sell your shares back to the pool early from Positions." |
| 1:35–1:55 | Tap **`+`** in the top bar → `CreateMarketSheet`: preview a **Price Target** (live Black-Scholes `Φ(d₂)`, `$100` seed default) and switch to **Custom Question** (1% creator fee + `/admin` eligibility review). | "Anyone can launch a `$PREDICT` pm-AMM market in two taps: trustless Pyth price targets go live immediately, and custom questions earn creators 1% of every trade while `/admin` reviews eligibility on-chain." |
| 1:55–2:20 | Tap the `$USDC` balance pill → **Positions** (Portfolio Summary, prediction **Sell**, perp TP/SL, **Share Call Receipt** `/api/og`), then tap **Leaders** in the header → **Leaderboard** (Forecasters by Bayesian Brier, Perp Traders by leverage-adjusted ROI). | "No vanity follower counts or raw dollar leaderboards — forecasters are ranked by Bayesian Brier calibration and perp traders by leverage-adjusted ROI." |
| 2:20–2:50 | Switch to **Wallet** (claim `@username`, QR, passkey) and **Settings** (7 themes + **Blind Mode**), flash `/api/stats` & `/admin` Writing Studio (liquidity chart, Send USDC, Review Queue). Title card: **flick: swipe to trade · flickperps.vercel.app · github.com/devIykee/flick**. | "Seven themes, Blind Mode to beat herding, verifiable on-chain numbers at `/api/stats`, and peer-reviewed math behind every mechanism. flick. Swipe to trade." |

### If something goes wrong while recording

- **"price is updating" toast:** the on-chain Pyth price is older than 20 s. Wait 3 seconds and swipe again; the app pushes a fresh price itself.
- **No sports or Polymarket cards:** `/admin` → **run keeper** two or three times (one market of each kind per round).
- **Trade failed:** check the toast. "not enough SOL for fees" means tap get funds in the wallet. Anything else: open the explorer link from the wallet's activity.
