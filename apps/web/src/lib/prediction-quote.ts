import { createReadOnlyPmAmmClient, DEVNET_USDC_MINT, PM_AMM_PROGRAM_ID, USDC_PRECISION } from "@flick/sdk";
import { estimateSwapOutput } from "@pm-amm/sdk/math";
import type { Connection, PublicKey } from "@solana/web3.js";

import { accruedCurve } from "./prediction-price";


/**
 * Minimum outcome tokens (micro units) for a prediction swipe: pm-AMM's own curve math on the
 * accrued curve at swipe time, with the 2% fee taken from the USDC in, less `slippageBps` (a user setting). If the pool moves more than
 * that before the swap lands, the program rejects it instead of filling at a worse price.
 */
export async function quoteMinOutputMicro(
  connection: Connection,
  marketPda: PublicKey,
  side: "yes" | "no",
  stakeUsd: number,
  slippageBps: number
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
  return Math.floor(output * (1 - slippageBps / 10_000));
}

/** The curve's x (YES reserve) at a given y (NO reserve): pm-AMM's x(u), y(u) parametrisation. */
function xOnCurve(yTarget: number, lEff: number, phi: (u: number) => number, Phi: (u: number) => number): number {
  // y(u) = L·(u·Φ(u) + φ(u)) increases with u; x(u) = y(u) − L·u.
  let lo = -8;
  let hi = 8;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (lEff * (mid * Phi(mid) + phi(mid)) < yTarget) lo = mid;
    else hi = mid;
  }
  const u = (lo + hi) / 2;
  return lEff * (u * Phi(u) + phi(u) - u);
}

/**
 * Minimum USDC (micro units) for selling `sharesMicro` YES or NO back to the pool, on the accrued
 * curve at sell time, after the 2% fee and less `slippageBps`. Selling YES puts the shares into
 * the pool and takes out USDC by redeeming complete sets: the pool ends at (x + s − out, y − out),
 * which must sit on the curve; `out` is found by bisection (the gap grows monotonically with it).
 * NO is the mirror image. The program rejects the sale if the pool has moved past the minimum.
 */
export async function quoteSellMinOutputMicro(
  connection: Connection,
  marketPda: PublicKey,
  side: "yes" | "no",
  sharesMicro: number,
  slippageBps: number
): Promise<number> {
  const [{ SWAP_FEE_BPS }, { phi, capitalPhi }, client] = await Promise.all([
    import("@pm-amm/sdk"),
    import("@pm-amm/sdk/math"),
    createReadOnlyPmAmmClient(connection, PM_AMM_PROGRAM_ID, DEVNET_USDC_MINT),
  ]);
  const m = await client.fetchMarket(marketPda);
  if (!m) throw new Error("prediction market not found");
  const { x, y, lEff } = accruedCurve(m, Date.now() / 1000);
  // Work in "own side / other side" terms so one solver covers YES and NO.
  const [own, other] = side === "yes" ? [x, y] : [y, x];
  const ownOnCurve = (otherReserve: number) =>
    side === "yes" ? xOnCurve(otherReserve, lEff, phi, capitalPhi) : otherFromX(otherReserve);
  // For NO the curve is symmetric with x and y swapped: y(x) solves the same equation in −u.
  function otherFromX(xTarget: number): number {
    let lo = -8;
    let hi = 8;
    for (let i = 0; i < 60; i++) {
      const mid = (lo + hi) / 2;
      // x(u) = L·(u·Φ(u) + φ(u) − u) decreases with u.
      if (lEff * (mid * capitalPhi(mid) + phi(mid) - mid) > xTarget) lo = mid;
      else hi = mid;
    }
    const u = (lo + hi) / 2;
    return lEff * (u * capitalPhi(u) + phi(u));
  }
  let lo = 0;
  let hi = Math.min(sharesMicro, other);
  for (let i = 0; i < 60; i++) {
    const out = (lo + hi) / 2;
    if (ownOnCurve(other - out) - (own + sharesMicro - out) < 0) lo = out;
    else hi = out;
  }
  const gross = lo;
  return Math.floor(gross * (1 - SWAP_FEE_BPS / 10_000) * (1 - slippageBps / 10_000));
}
