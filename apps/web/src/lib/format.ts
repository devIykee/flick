import type { Format } from "@number-flow/react";

/**
 * Price format for a market. Pass the stable 24h base where there is one, so a card never gains
 * or loses digits mid-session (which would reflow the big number).
 */
export function priceFormat(referenceUsd: number): Format {
  const digits = referenceUsd >= 10_000 ? 0 : 2;
  return { style: "currency", currency: "USD", minimumFractionDigits: digits, maximumFractionDigits: digits };
}

/** e.g. `resolves fri 4pm UTC`. */
export function resolvesLabel(expiryTs: number): string {
  const d = new Date(expiryTs * 1000);
  const day = d.toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" }).toLowerCase();
  const h = d.getUTCHours();
  const hour = `${h % 12 === 0 ? 12 : h % 12}${h < 12 ? "am" : "pm"}`;
  return `resolves ${day} ${hour} UTC`;
}

/** e.g. `68% flicked long`, or the minority-side flip when under half. */
export function sentimentLabel(pct: number | null, kind: "perp" | "prediction"): string {
  if (pct === null) return "no flicks yet";
  const [up, down] = kind === "perp" ? ["long", "short"] : ["yes", "no"];
  const rounded = Math.round(pct);
  return rounded >= 50 ? `${rounded}% flicked ${up}` : `${100 - rounded}% flicked ${down}`;
}

/** e.g. `$10 · 5x`, or `$10` on prediction cards where leverage does not apply. */
export function sizeLabel(sizeUsd: number, leverage: number | null): string {
  return leverage === null ? `$${sizeUsd}` : `$${sizeUsd} · ${leverage}x`;
}
