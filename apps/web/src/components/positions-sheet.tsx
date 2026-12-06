"use client";

import { computeUnrealizedPnl1e6, USDC_PRECISION, type PythPriceSnapshot } from "@flick/sdk";
import NumberFlow from "@number-flow/react";
import type { MotionValue } from "framer-motion";

import type { MarketSymbol } from "@/lib/feed-types";
import type { OpenPositionItem } from "@/lib/flick";

import { Pressable } from "./pressable";
import { Sheet } from "./sheet";

const HEIGHT_FRACTION = 0.7;
const to1e6 = (usd: number) => BigInt(Math.round(usd * USDC_PRECISION));

/** Perp rows carry their market symbol as the title. */
function isMarketSymbol(s: string): s is MarketSymbol {
  return s === "SOL" || s === "BTC" || s === "ETH";
}

/** Live perp PnL in USD from the SDK's on-chain-matching math, or null without a usable price. */
function livePnlUsd(p: OpenPositionItem, price: PythPriceSnapshot | undefined): number | null {
  if (p.entryPriceUsd === undefined || !price || price.priceUsd <= 0) return null;
  const pnl = computeUnrealizedPnl1e6(to1e6(p.sizeUsd), to1e6(p.entryPriceUsd), to1e6(price.priceUsd), p.side === "long");
  return Number(pnl) / USDC_PRECISION;
}

const PNL_FORMAT = { style: "currency", currency: "USD", signDisplay: "always", minimumFractionDigits: 2, maximumFractionDigits: 2 } as const;

function Row({
  p,
  price,
  onClose,
  onClaim,
}: {
  p: OpenPositionItem;
  price: PythPriceSnapshot | undefined;
  onClose: () => void;
  onClaim: () => void;
}) {
  const isPerp = p.kind === "perp";
  const pnl = isPerp ? livePnlUsd(p, price) : null;
  const size =
    isPerp && p.leverage ? `$${(p.sizeUsd / p.leverage).toFixed(2)} · ${p.leverage}x` : `${p.sizeUsd.toFixed(2)} shares`;
  const sideColor = p.side === "long" || p.side === "yes" ? "text-long border-long" : "text-short border-short";
  const btn = "h-5 shrink-0 rounded-full border border-border px-2 text-body font-medium disabled:text-muted";

  return (
    <li className="flex items-center gap-2 py-1.5">
      <div className="min-w-0 flex-1">
        <p className="truncate text-body font-semibold">{p.title}</p>
        <div className="mt-0.5 flex items-center gap-1 text-body text-muted">
          <span className={`inline-flex h-2.5 items-center rounded-full border px-1 text-label font-medium uppercase ${sideColor}`}>
            {p.side}
          </span>
          <span>{size}</span>
        </div>
      </div>
      {isPerp && (
        <span className={`text-body font-semibold ${pnl === null ? "text-muted" : pnl >= 0 ? "text-long" : "text-short"}`}>
          {pnl === null ? "—" : <NumberFlow value={pnl} format={PNL_FORMAT} locales="en-US" />}
        </span>
      )}
      {isPerp ? (
        <Pressable className={btn} disabled={!price || price.isPaused} onClick={onClose}>
          close
        </Pressable>
      ) : p.canClaim ? (
        <Pressable className={btn} onClick={onClaim}>
          claim
        </Pressable>
      ) : (
        <span className="shrink-0 px-2 text-body text-muted">{p.resolved ? "lost" : "pending"}</span>
      )}
    </li>
  );
}

/**
 * Positions sheet (docs/ui.md d): one list of on-chain positions. Perp PnL recomputes from the
 * live price every tick; close is disabled while that market's price is paused because the
 * program would reject it. Predictions show "pending" until resolved, then "claim" if won.
 */
export function PositionsSheet({
  open,
  onClose,
  progress,
  positions,
  loaded,
  prices,
  onClosePosition,
  onClaim,
}: {
  open: boolean;
  onClose: () => void;
  progress: MotionValue<number>;
  positions: readonly OpenPositionItem[];
  loaded: boolean;
  prices: Partial<Record<MarketSymbol, PythPriceSnapshot>>;
  onClosePosition: (p: OpenPositionItem) => void;
  onClaim: (p: OpenPositionItem) => void;
}) {
  return (
    <Sheet open={open} onClose={onClose} heightFraction={HEIGHT_FRACTION} progress={progress} label="positions">
      {loaded && positions.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-2 pb-6">
          <p className="text-body text-muted">no positions. go flick something.</p>
          <Pressable className="h-6 rounded-full bg-accent px-4 text-body font-semibold text-bg" onClick={onClose}>
            back to feed
          </Pressable>
        </div>
      ) : (
        <ul
          className="min-h-0 flex-1 touch-pan-y overflow-y-auto overscroll-contain px-2 pb-2"
          // A list taller than the sheet scrolls; then only the grabber drags the sheet.
          onPointerDown={(e) => {
            if (e.currentTarget.scrollHeight > e.currentTarget.clientHeight) e.stopPropagation();
          }}
        >
          {positions.map((p) => (
            <Row
              key={p.id}
              p={p}
              price={isMarketSymbol(p.title) ? prices[p.title] : undefined}
              onClose={() => onClosePosition(p)}
              onClaim={() => onClaim(p)}
            />
          ))}
        </ul>
      )}
    </Sheet>
  );
}
