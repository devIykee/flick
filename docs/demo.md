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

1. **Wallet and funds:** open the app (https://flick-lovat.vercel.app or `http://localhost:3000`). A devnet wallet is created in the browser; tap `get devnet funds` for 0.05 SOL (fees) and $500 mock USDC. Returning on another device: `have a passkey? sign in` restores the same wallet.
2. **Tutorial:** the first card nudges right, left and up to show the gestures; your first swipe ends it (replay it from settings).
3. **Perp:** on a `PERP` card, swipe right to long or left to short. Tap the `$10 · 5x` line (or long-press) for the size sheet: pick size and leverage and read the fill, liquidation, fees, funding and open interest before you trade. The toast goes pending → green with a `view tx` explorer link.
4. **Price prediction:** a card like `will SOL be above $62 by monday 6pm UTC?` shows SOL's live price against the strike, a dashed strike line and a countdown. Swipe right for yes, left for no; it is a real pm-AMM swap. At expiry the keeper (or anyone) settles it from Pyth's price at that second.
5. **Sports:** a card like `will Venezia beat Sassuolo?` plays the teams' latest official highlights behind the badges and says where to watch. Same swipe; the keeper settles it from the final score.
6. **Skip:** swipe up. The feed ranks the next cards by what you have not seen and what moved; repeats say how much they moved since you looked.
7. **Positions:** tap the stack icon. Tap a row for its details; perps also get `close 25%` / `close 50%` and take-profit / stop-loss chips; `close` settles PnL and funding; resolved winners show `claim`.
8. **Wallet and settings:** in the positions sheet's bottom bar, the balance opens the wallet (balances, activity, `secure with passkey`, key export for Solflare) and the gear opens settings (themes, defaults, transaction speed, slippage, haptics, network status).
9. **Operators:** `/admin` with `ADMIN_SECRET`: keeper and oracle health, push prices, run the keeper, create a price or sports market, add liquidity, resolve.

## Demo Video Script (≈ 2:50)

Record the phone screen (or Chrome device mode at 390×844) on https://flick-lovat.vercel.app, with voice over. The judging question is "could this be a real product that people will actually use?", so every scene shows a real devnet transaction or real data, never a mock.

### Before recording

- [ ] Keeper wallet funded (≥ 0.5 SOL) and the app opened a few minutes earlier, so background keeper rounds have created sports and Polymarket / Panta markets. Check `/admin` → run keeper if the feed has only price cards.
- [ ] A fresh browser profile (to show onboarding), plus a second profile that already holds a position (for the positions scene).
- [ ] Phone on Do Not Disturb, brightness up, notifications off. Sound on: the highlights play muted, so the voice is the only audio.

### Shot list

| Time | On screen | Voice over |
| --- | --- | --- |
| 0:00–0:12 | The feed scrolling: SOL card with the Solana logo, a football match with highlights playing, a Polymarket question with its photo. | "This is flick. Perps and prediction markets on Solana, as a feed. Every card is a market, and every swipe is a real trade." |
| 0:12–0:30 | Fresh profile: onboarding → **create passkey** → Face ID / fingerprint → funds arrive. | "No wallet app, no seed phrase. One tap creates a passkey, and the passkey *is* your wallet. Sign in on any device and you get the same wallet back. It's funded with devnet USDC to play with." |
| 0:30–0:50 | SOL perp card. Swipe right → **pending** toast → **confirmed** with the explorer link. | "See SOL moving? Swipe right to go long, left to short. That's a real position on our perps program, priced by Pyth. Confirmed in about a second." |
| 0:50–1:15 | Tap the middle of the SOL card → trading view: candles, open interest, **holders** with live PnL, **feed** of recent trades, then **about**. | "Tap any card for the full picture: candles, open interest, who's holding this market and how they're doing, and every trade as it lands. All of it read straight from the chain." |
| 1:15–1:35 | A price prediction: "will ETH be above $1,450 by Friday?" Tap → strike line on the candles → **yes 48¢**. | "Predictions work the same way. Will ETH be above $1,450 on Friday? The line is the strike. Tap yes, and you own shares that pay a dollar if you're right. At expiry the market settles itself from Pyth. Nobody holds an admin key." |
| 1:35–1:55 | A football card with highlights behind the badges; then a Polymarket-mirrored question with "via polymarket", the price-gap chip, and Panta's "Powered by Panta". | "Real fixtures too, with the latest highlights and where to watch. Questions from Polymarket and Panta flow in automatically, and when another venue prices the same question differently, flick shows the gap." |
| 1:55–2:10 | Swipe up a few times (on desktop, a trackpad swipe or ↓). | "Not interested? Swipe up. The feed ranks what you haven't seen and what moved since you last looked, so it never loops." |
| 2:10–2:30 | Positions sheet: a perp row → **close 50%**, then set a take-profit; wallet view with QR code. | "Your positions are one tap away. Close part of one, set a take-profit or stop-loss, and the keeper executes it even when the app is closed. Your wallet has a QR code to receive, and you can export to Solflare." |
| 2:30–2:50 | Settings themes flick by; end on the feed. Title card: **flick: swipe to trade · flick-lovat.vercel.app · github.com/devIykee/flick**. | "Five themes, real research behind every number on the card, and it's all open source. flick. Swipe to trade." |

### If something goes wrong while recording

- **"price is updating" toast:** the on-chain Pyth price is older than 20 s. Wait 3 seconds and swipe again; the app pushes a fresh price itself.
- **No sports or Polymarket cards:** `/admin` → **run keeper** two or three times (one market of each kind per round).
- **Trade failed:** check the toast. "not enough SOL for fees" means tap get funds in the wallet. Anything else: open the explorer link from the wallet's activity.
