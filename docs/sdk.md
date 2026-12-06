# SDK Reference (`@flick/sdk`)

Shared TypeScript client consumed by `apps/web` and integration tests.

## Installation

```bash
pnpm --dir packages/sdk install
pnpm --dir packages/sdk build
```

## Browser Use

Anchor instruction discriminators are precomputed byte constants instead of Node `crypto`, so the instruction builders bundle for the browser. The SDK uses the Node `Buffer` global at module load; browser apps must install it before importing the SDK (`apps/web/src/lib/buffer-polyfill.ts`).

## Exported Functions

### Pyth Oracle (`src/pyth.ts`)

- `PYTH_PRICE_ACCOUNTS`: `{ SOL, BTC, ETH }` — canonical Pyth Push Oracle shard-0 `PriceUpdateV2` PDAs (`7UVimff...`, `4cSM2e6...`, `42amVS4...`).
- `evaluatePythPrice(feedId, rawPrice, rawConf, expo, publishTime, nowSecs?) => PythPriceSnapshot`
  Validates raw Pyth fields against `MAX_ORACLE_AGE_SECS = 30` and `MAX_ORACLE_CONF_BPS = 100` (1%). Returns `isPaused: true` with `pauseReason: "stale" | "confidence" | "invalid"` when unsafe.
- `fetchPythPricesOnChain(connection, accounts?) => Promise<Record<"SOL" | "BTC" | "ETH", PythPriceSnapshot>>`
  Reads canonical Pyth Push Oracle `PriceUpdateV2` accounts directly from Solana RPC (zero external HTTP dependencies) and runs `evaluatePythPrice`.
- `fetchPythPrices(feedIds, hermesUrl?) => Promise<Record<string, PythPriceSnapshot>>`
  Optional Hermes REST fetcher.

```ts
import { Connection } from "@solana/web3.js";
import { fetchPythPricesOnChain } from "@flick/sdk";

const prices = await fetchPythPricesOnChain(new Connection(rpcUrl, "confirmed"));
if (prices.SOL.isPaused) {
  // UI displays "price paused" and disables swipe commits
}
```

### Fixed-Point Math (`src/math.ts`)

- `computeLiquidationPrice1e6(entryPrice1e6, leverage, isLong, maintenanceMarginBps?) => bigint`
  Exact BigInt mirror of on-chain `flick_perps::math::compute_liquidation_price`.
- `computeLiquidationPriceUsd(entryPriceUsd, leverage, isLong, maintenanceMarginBps?) => number`
  Display helper for the Size Sheet liquidation line.
- `computeUnrealizedPnl1e6(sizeNotional1e6, entryPrice1e6, currentPrice1e6, isLong) => bigint`
  Directional unrealized PnL with pool-favored rounding.
- `estimatePredictionMaxPayoutUsd(stakeUsd, side, probYes, feeRate?) => number`
  Max payout estimate for a prediction swipe net of the `$PREDICT` pm-AMM 2% USDC-leg fee.

```ts
import { computeLiquidationPriceUsd, estimatePredictionMaxPayoutUsd } from "@flick/sdk";

const liq = computeLiquidationPriceUsd(200, 5, true); // 170
const maxPayout = estimatePredictionMaxPayoutUsd(10, "yes", 0.5); // 19.6
```

### Perpetuals (`src/perps.ts`)

- `getPoolPda(programId?) => [PublicKey, number]`
- `getVaultPda(programId?) => [PublicKey, number]`
- `getMarketPda(marketId, programId?) => [PublicKey, number]`
- `getPositionPda(market, trader, programId?) => [PublicKey, number]`
- `buildOpenPositionIx(params: OpenPositionParams) => TransactionInstruction`
- `buildClosePositionIx(params: ClosePositionParams) => TransactionInstruction`
- `buildLiquidateIx(params: LiquidateParams) => TransactionInstruction`

```ts
import { buildOpenPositionIx, PYTH_PRICE_ACCOUNTS } from "@flick/sdk";

const ix = buildOpenPositionIx({
  trader: wallet.publicKey,
  marketId: 0, // SOL
  isLong: true,
  collateralUsd: 10,
  leverage: 5,
  pythPriceAccount: PYTH_PRICE_ACCOUNTS.SOL,
});
```

### Predictions (`src/predictions.ts`)

- `createReadOnlyPmAmmClient(connection, programId?, usdcMint?) => Promise<PmAmmClient>`
- `getResolverConfigPda(pmAmmMarket, resolverProgramId?) => [PublicKey, number]`
- `getMarketAuthorityPda(pmAmmMarket, resolverProgramId?) => [PublicKey, number]`
- `buildPredictionSwipeIx(client, signer, marketPda, side, stakeUsd, minOutputMicro?) => Promise<TransactionInstruction>`
- `buildResolveWithPythIx(pmAmmMarket, pythPriceAccount, resolverProgramId?, pmAmmProgramId?) => TransactionInstruction` (5 accounts including `market_authority` PDA)

```ts
import { Connection } from "@solana/web3.js";
import { createReadOnlyPmAmmClient, buildPredictionSwipeIx } from "@flick/sdk";

const pm = await createReadOnlyPmAmmClient(new Connection(rpcUrl));
const ix = await buildPredictionSwipeIx(pm, wallet.publicKey, marketPda, "yes", 10, minOut);
```

### Web Execution Helpers (`apps/web/src/lib/flick.ts` + `useFlickWallet()`)

- `useFlickWallet()`: Auto-generated embedded devnet wallet (`localStorage`, Safari Private Browsing safe) with `balancesLoaded`, FIFO HTTP-polling `signAndSend`, and `fundWallet()`.
- `executePerpSwipe`, `closePerpPosition`: silent single-flick perp open/close.
- `executePredictionSwipe`: bundles `1_000_000` CU + idempotent YES/NO ATAs + `$PREDICT` pm-AMM swap.
- `fetchOpenPerpPositions`, `fetchOpenPredictionPositions`, `claimPredictionWinnings`: Positions Sheet reads & winning claims.

### Program upgrade builders (`src/perps.ts`, 2026-12-06)

- `getInsurancePda()`, `getMarketRiskPda(market)`, `getTriggerOrderPda(position)`
- `buildDecreasePositionIx({ trader, marketId, closeBps, pythPriceAccount })` — partial close, `closeBps` 1–9999
- `buildSetTriggersIx({ owner, marketId, takeProfitUsd, stopLossUsd })` — 0 turns a side off
- `buildCancelTriggersIx({ owner, marketId })`
- `buildExecuteTriggerIx({ keeper, owner, marketId, pythPriceAccount })` — permissionless; keeper earns 0.10 USDC
- `buildInitInsuranceIx({ payer })`, `buildInitMarketRiskIx({ payer, marketId })` — one-time, permissionless
- `buildSetRiskParamsIx({ authority, marketId, targetVarPerSec1e18, halfLifeSecs, minCapScaleBps })` — pool authority

`buildOpenPositionIx`, `buildClosePositionIx` and `buildLiquidateIx` now append the `Insurance` and `MarketRisk` accounts. Programs before the upgrade ignore trailing accounts, so the same builders work before and after it. `buildClosePositionIx` also appends the position's `TriggerOrder` PDA, and `buildLiquidateIx` that PDA plus the trader, so the program closes any TP/SL order with the position (a no-op when none exists).

