# SDK Reference (`@flick/sdk`)

Shared TypeScript client consumed by `apps/web` and integration tests.

## Installation

```bash
pnpm --dir packages/sdk install
pnpm --dir packages/sdk build
```

## Browser Use

Anchor instruction discriminators are precomputed constants (`PERPS_IX_DISCRIMINATORS`, `RESOLVE_WITH_PYTH_DISCRIMINATOR`, checked against `sha256("global:<name>")` in `tests/discriminators.test.ts`) instead of Node `crypto`, so the instruction builders bundle for the browser. The SDK uses the Node `Buffer` global; browser apps must provide it (`apps/web/src/lib/buffer-polyfill.ts`).

## Exported Functions

### Pyth Oracle (`src/pyth.ts`)

- `evaluatePythPrice(feedId, rawPrice, rawConf, expo, publishTime, nowSecs?) => PythPriceSnapshot`
  Validates raw Pyth fields against `MAX_ORACLE_AGE_SECS = 30` and `MAX_ORACLE_CONF_BPS = 100` (1%). Returns `isPaused: true` with `pauseReason: "stale" | "confidence" | "invalid"` when unsafe.
- `fetchPythPrices(feedIds, hermesUrl?) => Promise<Record<string, PythPriceSnapshot>>`
  Fetches latest prices from Pyth Hermes REST API and runs `evaluatePythPrice` on each feed.

```ts
import { fetchPythPrices, PYTH_FEED_IDS } from "@flick/sdk";

const prices = await fetchPythPrices([PYTH_FEED_IDS.SOL, PYTH_FEED_IDS.BTC]);
if (prices[PYTH_FEED_IDS.SOL].isPaused) {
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
import { buildOpenPositionIx } from "@flick/sdk";

const ix = buildOpenPositionIx({
  trader: wallet.publicKey,
  marketId: 0, // SOL
  isLong: true,
  collateralUsd: 10,
  leverage: 5,
  pythPriceAccount,
});
```

### Predictions (`src/predictions.ts`)

- `createReadOnlyPmAmmClient(connection, programId?, usdcMint?) => PmAmmClient`
- `getResolverConfigPda(pmAmmMarket, resolverProgramId?) => [PublicKey, number]`
- `buildPredictionSwipeIx(client, signer, marketPda, side, stakeUsd, minOutputMicro?) => Promise<TransactionInstruction>`
- `buildResolveWithPythIx(pmAmmMarket, pythPriceAccount, resolverProgramId?, pmAmmProgramId?) => TransactionInstruction`

```ts
import { Connection } from "@solana/web3.js";
import { createReadOnlyPmAmmClient, buildPredictionSwipeIx } from "@flick/sdk";

const pm = createReadOnlyPmAmmClient(new Connection(rpcUrl));
const ix = await buildPredictionSwipeIx(pm, wallet.publicKey, marketPda, "yes", 10, minOut);
```
