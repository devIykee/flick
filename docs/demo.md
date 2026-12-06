# Demo Reproduction Guide (Solana Devnet)

## Prerequisites

- Node.js 22+, `pnpm` 10+
- Rust & Cargo (for running Anchor unit tests)
- A Solana wallet browser extension or mobile app (**Phantom**, **Solflare**, or **Backpack**) switched to **Solana Devnet**

## Run Locally (Under 5 Commands)

```bash
git clone https://github.com/devIykee/flick.git && cd flick
pnpm install && cp .env.example apps/web/.env.local
pnpm --filter @flick/sdk test && cargo test --manifest-path programs/Cargo.toml
pnpm dev
```

Set `PYTH_API_KEY` in `apps/web/.env.local` first (Hermes requires a key since the Aug 26, 2026 Pyth Core upgrade). `pnpm dev` builds `@flick/sdk` and starts `apps/web` at `http://localhost:3000`. Next.js reads env from `apps/web/.env.local`, not the repo root. Open it at `390x844` (device toolbar) or on a phone on the same network. `pnpm build` and `pnpm typecheck` at the root cover the SDK and the web app.

## End-to-End Devnet Walkthrough

1. **Connect wallet:** Open the web app (live Vercel URL or local `apps/web`), switch Phantom / Solflare / Backpack to **Devnet**, and tap `connect wallet`.
2. **Get devnet funds:** If your devnet SOL or mock USDC balance is zero, tap `get devnet funds` once on onboarding to receive devnet SOL + mock USDC (`3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ`).
3. **Swipe a perp card:** On the `SOL` `PERP` card, swipe right (`LONG`) or left (`SHORT`) — or tap the bottom `$10 · 5x` pill / long-press 400ms to change size (`$5/$10/$25/$50`) and leverage (`2x/5x/10x`). Approve the wallet signature. Watch the pending toast turn green with a Solana Explorer (devnet) link.
4. **Swipe a prediction card:** Swipe right (`YES`) or left (`NO`) on `"will SOL be above $X by friday 4pm UTC?"`. This executes a live swap on `$PREDICT` pm-AMM (`GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`).
5. **Manage & close / claim:** Tap the positions icon in the top bar to open the Positions Sheet. Tap `close` on an open perp to settle PnL + funding back to your wallet, or `claim` on a resolved winning prediction after `flick_resolver::resolve_with_pyth` executes at expiry.
