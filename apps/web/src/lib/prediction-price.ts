import { i80f48ToNumber, priceFromReserves } from "@pm-amm/sdk/math";

/** The pm-AMM `Market` fields the YES price depends on (raw I80F48 values). */
export interface PmAmmReserves {
  reserveYes: { toString(): string };
  reserveNo: { toString(): string };
  lZero: { toString(): string };
  endTs: { toString(): string };
}

/**
 * YES probability from reserves via pm-AMM's own math: `P = Φ((y − x) / L_eff)` with
 * `L_eff = L₀·√(T − t)` in seconds. Checked against devnet: the seeded markets read back their
 * `initial_price_bps` and the curve invariant holds to 0.1%.
 */
export function probYesFromReserves(m: PmAmmReserves, nowSecs: number): number {
  const remaining = Number(m.endTs.toString()) - nowSecs;
  const lEff = i80f48ToNumber(BigInt(m.lZero.toString())) * Math.sqrt(Math.max(remaining, 1));
  return priceFromReserves(
    i80f48ToNumber(BigInt(m.reserveYes.toString())),
    i80f48ToNumber(BigInt(m.reserveNo.toString())),
    lEff
  );
}
