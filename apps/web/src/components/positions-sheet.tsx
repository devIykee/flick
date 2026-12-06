"use client";

import { computeUnrealizedPnl1e6, USDC_PRECISION, type PythPriceSnapshot } from "@flick/sdk";
import NumberFlow from "@number-flow/react";
import type { MotionValue } from "framer-motion";
import { useState } from "react";

import type { TriggerOrder } from "@/hooks/use-trigger-orders";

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

const TP_STEPS = [5, 10, 25] as const;
const SL_STEPS = [5, 10, 25] as const;
const usd = (v: number) =>
  v.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: v >= 10_000 ? 0 : 2 });

/** Trigger price `pct` away from entry in the profitable (`tp`) or losing (`sl`) direction. */
function triggerPrice(entry: number, isLong: boolean, kind: "tp" | "sl", pct: number): number {
  const up = (kind === "tp") === isLong;
  return Math.round(entry * (1 + (up ? pct : -pct) / 100) * 100) / 100;
}

/** Which chip a stored price corresponds to (within 0.5% of entry), or null for "custom". */
function matchStep(entry: number, isLong: boolean, kind: "tp" | "sl", price: number | null, steps: readonly number[]) {
  if (price === null) return 0;
  return steps.find((s) => Math.abs(triggerPrice(entry, isLong, kind, s) - price) <= entry * 0.005) ?? null;
}

function Chip({ selected, onPress, children }: { selected: boolean; onPress: () => void; children: string }) {
  return (
    <Pressable
      aria-pressed={selected}
      onClick={onPress}
      className={`h-4 flex-1 rounded-full text-label font-medium uppercase ${
        selected ? "bg-text text-bg" : "border border-border text-text"
      }`}
    >
      {children}
    </Pressable>
  );
}

/**
 * Partial close and TP/SL for one perp. One tap sends: chips, no inputs, like the size sheet.
 * Percentages are from entry and flip direction for shorts.
 */
function PerpControls({
  p,
  order,
  onDecrease,
  onSetTriggers,
}: {
  p: OpenPositionItem;
  order: TriggerOrder | undefined;
  onDecrease: (pct: number) => void;
  onSetTriggers: (tpUsd: number, slUsd: number) => void;
}) {
  const entry = p.entryPriceUsd ?? 0;
  const isLong = p.side === "long";
  const tp = order?.takeProfitUsd ?? null;
  const sl = order?.stopLossUsd ?? null;
  const tpStep = matchStep(entry, isLong, "tp", tp, TP_STEPS);
  const slStep = matchStep(entry, isLong, "sl", sl, SL_STEPS);
  const setTp = (pct: number) => onSetTriggers(pct === 0 ? 0 : triggerPrice(entry, isLong, "tp", pct), sl ?? 0);
  const setSl = (pct: number) => onSetTriggers(tp ?? 0, pct === 0 ? 0 : triggerPrice(entry, isLong, "sl", pct));
  return (
    <div className="flex flex-col gap-1 pb-2">
      <div className="flex gap-1">
        <Chip selected={false} onPress={() => onDecrease(25)}>close 25%</Chip>
        <Chip selected={false} onPress={() => onDecrease(50)}>close 50%</Chip>
      </div>
      <p className="mt-1 text-label font-medium text-muted uppercase">take profit</p>
      <div className="flex gap-1">
        <Chip selected={tpStep === 0} onPress={() => setTp(0)}>off</Chip>
        {TP_STEPS.map((s) => (
          <Chip key={s} selected={tpStep === s} onPress={() => setTp(s)}>{`+${s}%`}</Chip>
        ))}
      </div>
      <p className="mt-1 text-label font-medium text-muted uppercase">stop loss</p>
      <div className="flex gap-1">
        <Chip selected={slStep === 0} onPress={() => setSl(0)}>off</Chip>
        {SL_STEPS.map((s) => (
          <Chip key={s} selected={slStep === s} onPress={() => setSl(s)}>{`−${s}%`}</Chip>
        ))}
      </div>
    </div>
  );
}

function Row({
  p,
  price,
  order,
  upgraded,
  onClose,
  onClaim,
  onDecrease,
  onSetTriggers,
}: {
  p: OpenPositionItem;
  price: PythPriceSnapshot | undefined;
  order: TriggerOrder | undefined;
  /** The upgraded program (partial close, TP/SL) is live. */
  upgraded: boolean;
  onClose: () => void;
  onClaim: () => void;
  onDecrease: (pct: number) => void;
  onSetTriggers: (tpUsd: number, slUsd: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const isPerp = p.kind === "perp";
  const pnl = isPerp ? livePnlUsd(p, price) : null;
  const size =
    isPerp && p.leverage ? `$${(p.sizeUsd / p.leverage).toFixed(2)} · ${p.leverage}x` : `${p.sizeUsd.toFixed(2)} shares`;
  const sideColor = p.side === "long" || p.side === "yes" ? "text-long border-long" : "text-short border-short";
  const btn = "h-5 shrink-0 rounded-full border border-border px-2 text-body font-medium disabled:text-muted";

  const expandable = isPerp && upgraded;
  const triggers = [
    order?.takeProfitUsd ? `tp ${usd(order.takeProfitUsd)}` : null,
    order?.stopLossUsd ? `sl ${usd(order.stopLossUsd)}` : null,
  ].filter(Boolean);
  return (
    <li>
    <div className="flex items-center gap-2 py-1.5">
      <button
        type="button"
        className="min-w-0 flex-1 text-left"
        disabled={!expandable}
        aria-expanded={expandable ? open : undefined}
        onClick={() => setOpen((v) => !v)}
      >
        <p className="truncate text-body font-semibold">{p.title}</p>
        <div className="mt-0.5 flex items-center gap-1 text-body text-muted">
          <span className={`inline-flex h-2.5 items-center rounded-full border px-1 text-label font-medium uppercase ${sideColor}`}>
            {p.side}
          </span>
          <span>{size}</span>
        </div>
        {triggers.length > 0 && <p className="mt-0.5 text-body text-muted">{triggers.join(" · ")}</p>}
      </button>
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
    </div>
    {expandable && open && <PerpControls p={p} order={order} onDecrease={onDecrease} onSetTriggers={onSetTriggers} />}
    </li>
  );
}

/**
 * Positions sheet (docs/ui.md d): one list of on-chain positions. Perp PnL recomputes from the
 * live price every tick; close is disabled while that market's price is paused because the
 * program would reject it. Predictions show "pending" until resolved, then "claim" if won.
 * Once the upgraded program is live, tapping a perp row opens partial close and TP/SL.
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
  orders,
  upgraded,
  onDecrease,
  onSetTriggers,
}: {
  open: boolean;
  onClose: () => void;
  progress: MotionValue<number>;
  positions: readonly OpenPositionItem[];
  loaded: boolean;
  prices: Partial<Record<MarketSymbol, PythPriceSnapshot>>;
  onClosePosition: (p: OpenPositionItem) => void;
  onClaim: (p: OpenPositionItem) => void;
  /** TP/SL orders by perp market id. */
  orders: Partial<Record<number, TriggerOrder>>;
  upgraded: boolean;
  onDecrease: (p: OpenPositionItem, pct: number) => void;
  onSetTriggers: (p: OpenPositionItem, tpUsd: number, slUsd: number) => void;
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
              order={p.marketId === undefined ? undefined : orders[p.marketId]}
              upgraded={upgraded}
              onClose={() => onClosePosition(p)}
              onClaim={() => onClaim(p)}
              onDecrease={(pct) => onDecrease(p, pct)}
              onSetTriggers={(tp, sl) => onSetTriggers(p, tp, sl)}
            />
          ))}
        </ul>
      )}
    </Sheet>
  );
}
