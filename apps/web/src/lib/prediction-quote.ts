import { createReadOnlyPmAmmClient, DEVNET_USDC_MINT, PM_AMM_PROGRAM_ID, USDC_PRECISION } from "@flick/sdk";
import { estimateSwapOutput } from "@pm-amm/sdk/math";
import type { Connection, PublicKey } from "@solana/web3.js";

import { accruedCurve } from "./prediction-price";

/** Accepted shortfall between the quoted and the executed output (1%). */
export const PREDICTION_SLIPPAGE_BPS = 100;

/**
 * Minimum outcome tokens (micro units) for a prediction swipe: pm-AMM's own curve math on the
 * accrued curve at swipe time, with the 2% fee taken from the USDC in, less slippage. If the pool moves more than
 * that before the swap lands, the program rejects it instead of filling at a worse price.
 */
export async function quoteMinOutputMicro(
  connection: Connection,
  marketPda: PublicKey,
  side: "yes" | "no",
  stakeUsd: number
): Promise<number> {
  // Lazy, like the SDK's own client: the full pm-AMM SDK only loads when a prediction is traded.
  const [{ SWAP_FEE_BPS }, client] = await Promise.all([
    import("@pm-amm/sdk"),
    createReadOnlyPmAmmClient(connection, PM_AMM_PROGRAM_ID, DEVNET_USDC_MINT),
  ]);
  const m = await client.fetchMarket(marketPda);
  if (!m) throw new Error("prediction market not found");
  const { x, y, lEff } = accruedCurve(m, Date.now() / 1000);
  const amountInMicro = stakeUsd * USDC_PRECISION * (1 - SWAP_FEE_BPS / 10_000);
  const { output } = estimateSwapOutput(x, y, lEff, amountInMicro, side);
  return Math.floor(output * (1 - PREDICTION_SLIPPAGE_BPS / 10_000));
}
