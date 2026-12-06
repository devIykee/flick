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

Runs 8 LiteSVM tests against the built `flick_perps.so`: position add and flip, partial close, take-profit execution with keeper reward, stale-order protection, insurance covering a gap, the volatility-scaled cap, and the updated SDK against the binary currently deployed on devnet.

`pnpm dev` builds `@flick/sdk` and starts `apps/web` at `http://localhost:3000`. Next.js reads env from `apps/web/.env.local`, not the repo root. Set `PYTH_API_KEY` there for 24h sparklines and change (optional; live prices come from Pyth on-chain). `pnpm build` and `pnpm typecheck` at the root cover the SDK and the web app.

## End-to-End Devnet Walkthrough

1. **Auto-generated wallet & faucet:** Open the web app (live Vercel URL or `http://localhost:3000`). A Solana devnet wallet is automatically generated and persisted per browser (no wallet extension required). Tap `get devnet funds` once to receive `0.05` devnet SOL (gas) + `$500` mock USDC (`8Z4XUCWgWRiqVwSERyTa6fjoWo3bTvb7nwm2oDZcNiBj`).
2. **Swipe a perp card:** On the `SOL` `PERP` card, swipe right (`LONG`) or left (`SHORT`) — or tap the bottom `$10 · 5x` pill / long-press 400ms to change size (`$5/$10/$25/$50`) and leverage (`2x/5x/10x`). Watch the non-blocking pending toast turn green with a Solana Explorer (devnet) link.
3. **Swipe a prediction card:** Swipe right (`YES`) or left (`NO`) on `"will SOL be above $200 by fri 4pm UTC?"`. Executes a live swap on `$PREDICT` pm-AMM (`GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`).
4. **Manage & close / claim:** Tap the positions icon in the top bar to open the Positions Sheet. Tap `close` on an open perp to settle PnL + funding back to your wallet, or `claim` on a resolved winning prediction after `flick_resolver::resolve_with_pyth` executes at expiry.
