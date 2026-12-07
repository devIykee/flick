import { computeLiquidationPriceUsd, DEFAULT_MAINTENANCE_MARGIN_BPS, type PythPriceSnapshot } from "@flick/sdk";

import type { PerpCard, PredictionCard } from "./feed-types";

/** pm-AMM's fee on the USDC leg of a swap. */
export const PREDICTION_FEE_RATE = 0.02;

/** One label / value line in a details list. */
export interface DetailRow {
  label: string;
  value: string;
}

/** `$1,234.56`, or no cents from $10k up. */
export function usd(v: number): string {
  const digits = Math.abs(v) >= 10_000 ? 0 : 2;
  return v.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: digits, maximumFractionDigits: digits });
}

/** `$1.2k` style for large aggregate numbers. */
export function usdCompact(v: number): string {
  return v.toLocaleString("en-US", { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 1 });
}

/** `mon dec 7, 6:00pm UTC`. */
export function utcDateTime(ts: number): string {
  const d = new Date(ts * 1000);
  const day = d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
  const h = d.getUTCHours();
  const m = String(d.getUTCMinutes()).padStart(2, "0");
  return `${day.toLowerCase()}, ${h % 12 === 0 ? 12 : h % 12}:${m}${h < 12 ? "am" : "pm"} UTC`;
}

/** `12s ago`, `3m ago`. */
export function ago(ts: number, now = Date.now() / 1000): string {
  const s = Math.max(0, Math.round(now - ts));
  return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.floor(s / 60)}m ago` : `${Math.floor(s / 3600)}h ago`;
}

/** Hourly funding as text: who pays and how much. */
export function fundingLabel(perHour: number): string {
  if (Math.abs(perHour) < 1e-8) return "0%/h · balanced";
  const pct = (Math.abs(perHour) * 100).toFixed(4);
  return `${perHour > 0 ? "longs" : "shorts"} pay ${pct}%/h`;
}

/**
 * What a perp swipe at this size and leverage would open. Mirrors `open_position`: the fee is
 * `collateral × leverage × fee`, taken from collateral before sizing, and the fill is the Pyth
 * price moved against the trader by its confidence band.
 */
export function perpOrderDetails(card: PerpCard, price: PythPriceSnapshot | undefined, collateralUsd: number, leverage: number): DetailRow[] {
  const s = card.stats;
  const feeRate = (s?.feeBps ?? 10) / 10_000;
  const mm = s?.maintenanceMarginBps ?? DEFAULT_MAINTENANCE_MARGIN_BPS;
  const openFee = collateralUsd * leverage * feeRate;
  const notional = (collateralUsd - openFee) * leverage;
  const rows: DetailRow[] = [];
  if (price && price.priceUsd > 0) {
    rows.push({
      label: "pyth price",
      value: `${usd(price.priceUsd)} · ${price.isPaused ? "paused" : ago(price.publishTime)}`,
    });
    rows.push({
      label: "fill",
      value: `long ${usd(price.priceUsd + price.confUsd)} · short ${usd(price.priceUsd - price.confUsd)}`,
    });
    rows.push({
      label: "liquidation",
      value: `long ${usd(computeLiquidationPriceUsd(price.priceUsd, leverage, true, mm))} · short ${usd(
        computeLiquidationPriceUsd(price.priceUsd, leverage, false, mm)
      )}`,
    });
  }
  rows.push({ label: "position size", value: `${usd(notional)} (${usd(collateralUsd - openFee)} × ${leverage}x)` });
  rows.push({ label: "fees", value: `${usd(openFee)} to open · ${(feeRate * 100).toFixed(2)}% to close` });
  if (s) {
    rows.push({ label: "funding", value: fundingLabel(s.fundingPerHour) });
    rows.push({ label: "open interest", value: `${usdCompact(s.longOiUsd)} long · ${usdCompact(s.shortOiUsd)} short` });
    rows.push({ label: "cap per side", value: `${usdCompact(s.oiCapUsd)} · pool ${usdCompact(s.poolTvlUsd)}` });
    rows.push({ label: "limits", value: `up to ${s.maxLeverage}x · min ${usd(s.minCollateralUsd)}` });
  }
  return rows;
}

/** Outcome shares a stake buys at the current price, before price impact. */
export function sharesFor(stakeUsd: number, sidePrice: number): number {
  return sidePrice > 0 ? (stakeUsd * (1 - PREDICTION_FEE_RATE)) / sidePrice : 0;
}

/** The exact settlement rule, in words. */
export function resolutionRule(card: PredictionCard): string {
  if (card.external) return `same outcome as ${card.external.source}'s market · ends ${utcDateTime(card.expiryTs)}`;
  if (card.event) {
    const outcome = card.event.sport === "football" ? `${card.event.away} win or a draw = no` : `${card.event.away} win = no`;
    return `yes if ${card.event.home} win · ${outcome} · final score from TheSportsDB`;
  }
  return card.strikeUsd === null
    ? `settled by the market's creator after ${utcDateTime(card.expiryTs)}`
    : `yes if pyth ${card.symbol}/USD ≥ ${usd(card.strikeUsd)} at ${utcDateTime(card.expiryTs)}`;
}

/** What a prediction swipe at this stake buys, and how the market settles. */
export function predictionOrderDetails(card: PredictionCard, stakeUsd: number, slippageBps: number): DetailRow[] {
  const yes = card.probYes;
  const no = 1 - yes;
  const yesShares = sharesFor(stakeUsd, yes);
  const noShares = sharesFor(stakeUsd, no);
  const rows: DetailRow[] = [
    { label: "price", value: `yes ${Math.round(yes * 100)}¢ · no ${Math.round(no * 100)}¢` },
    { label: "you get", value: `≈${yesShares.toFixed(2)} yes · ≈${noShares.toFixed(2)} no` },
    { label: "pays if right", value: `${usd(yesShares)} yes · ${usd(noShares)} no` },
    { label: "fees", value: `${usd(stakeUsd * PREDICTION_FEE_RATE)} (2%) · slippage ${slippageBps / 100}%` },
    { label: "rule", value: resolutionRule(card) },
    {
      label: "settles",
      value: card.resolverBacked
        ? "automatically from pyth · no admin key"
        : card.event
          ? "by flick's keeper from the final score"
          : card.external
            ? `by flick's keeper when ${card.external.source} resolves`
            : "by the market creator",
    },
  ];
  if (card.venues.length > 0) {
    rows.push({ label: "other venues", value: card.venues.map((v) => `${v.venue} ${Math.round(v.yes * 100)}¢`).join(" · ") });
  }
  if (card.gap) {
    const g = card.gap;
    rows.push({
      label: "price gap",
      value: `yes on ${g.buyYesOn} ${Math.round(g.yesPrice * 100)}¢ + no on ${g.buyNoOn} ${Math.round(g.noPrice * 100)}¢ pays $1 either way: ${Math.round(g.edge * 100)}¢ before fees and spreads`,
    });
  }
  if (card.external?.source === "panta" || card.venues.some((v) => v.venue === "panta")) rows.push({ label: "data", value: "Powered by Panta" });
  if (card.liquidityUsd !== null) rows.push({ label: "liquidity", value: usd(card.liquidityUsd) });
  if (card.yesHolders !== null && card.noHolders !== null) {
    rows.push({ label: "holders", value: `${card.yesHolders} yes · ${card.noHolders} no` });
  }
  return rows;
}
