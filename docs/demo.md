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
