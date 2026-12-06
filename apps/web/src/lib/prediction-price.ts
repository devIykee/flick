import { i80f48ToNumber, priceFromReserves } from "@pm-amm/sdk/math";

/** The pm-AMM `Market` fields the curve depends on (raw I80F48 / i64 values). */
export interface PmAmmReserves {
  reserveYes: { toString(): string };
  reserveNo: { toString(): string };
  lZero: { toString(): string };
  endTs: { toString(): string };
  lastAccrualTs: { toString(): string };
}

/**
 * The curve as the program will see it at `nowSecs`. Stored reserves are as of the last accrual;
 * as `L = L₀·√(T − t)` decays the program scales them by `L_now / L_last` before a swap.
 * Checked against a simulated devnet swap: the quote from this state matched the executed output
 * to 0.0004%, where unscaled reserves overstated it by ~10%.
 */
export function accruedCurve(m: PmAmmReserves, nowSecs: number): { x: number; y: number; lEff: number } {
  const end = Number(m.endTs.toString());
  const l0 = i80f48ToNumber(BigInt(m.lZero.toString()));
  const lNow = l0 * Math.sqrt(Math.max(end - nowSecs, 1));
  const lLast = l0 * Math.sqrt(Math.max(end - Number(m.lastAccrualTs.toString()), 1));
  const scale = lLast > 0 ? lNow / lLast : 1;
  return {
    x: i80f48ToNumber(BigInt(m.reserveYes.toString())) * scale,
    y: i80f48ToNumber(BigInt(m.reserveNo.toString())) * scale,
    lEff: lNow,
  };
}

/** YES probability, `P = Φ((y − x) / L_eff)` on the accrued curve (pm-AMM's own math). */
export function probYesFromReserves(m: PmAmmReserves, nowSecs: number): number {
  const { x, y, lEff } = accruedCurve(m, nowSecs);
  return priceFromReserves(x, y, lEff);
}
