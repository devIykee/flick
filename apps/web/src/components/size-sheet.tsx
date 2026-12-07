"use client";

import { LEVERAGE_CHIPS, SIZE_CHIPS_USD, type PythPriceSnapshot } from "@flick/sdk";
import { motion, type MotionValue } from "framer-motion";
import { useEffect, useId, useState } from "react";

import type { TradePrefs } from "@/hooks/use-trade-prefs";
import type { FeedCard } from "@/lib/feed-types";
import { perpOrderDetails, predictionOrderDetails } from "@/lib/trade-details";

import { Details } from "./details";
import { Pressable } from "./pressable";
import { ScrollArea } from "./scroll-area";
import { useSettings } from "./settings-provider";
import { Sheet, SheetHeader } from "./sheet";

const HEIGHT_FRACTION = 0.78;

function SegmentedPicker<T extends number>({
  label,
  options,
  value,
  onChange,
  format,
}: {
  label: string;
  options: readonly T[];
  value: T;
  onChange: (v: T) => void;
  format: (v: T) => string;
}) {
  const id = useId();
  return (
    <div>
      <p className="mb-0.75 px-0.5 text-[12px] font-semibold tracking-[0.03em] text-muted uppercase">{label}</p>
      <div className="relative flex rounded-[14px] bg-fill p-[3px]">
        {options.map((opt) => {
          const active = value === opt;
          return (
            <button
              key={opt}
              type="button"
              aria-pressed={active}
              onClick={() => onChange(opt)}
              className={`relative z-10 flex h-[38px] flex-1 items-center justify-center rounded-[11px] text-[14px] font-semibold tabular-nums transition-colors ${
                active ? "text-text" : "text-muted"
              }`}
            >
              {active && (
                <motion.span
                  layoutId={`pick-${id}`}
                  transition={{ type: "spring", visualDuration: 0.24, bounce: 0.08 }}
                  className="absolute inset-0 -z-10 rounded-[11px] bg-surface-2"
                  style={{ boxShadow: "inset 0 1px 0 var(--specular), 0 1px 4px rgb(0 0 0 / 0.25)" }}
                />
              )}
              {format(opt)}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export interface MirrorContext {
  mode: "mirror" | "fade";
  side: "left" | "right";
  trader: string;
  entryLabel: string;
}

/**
 * Apple-grade Size & Leverage sheet:
 * - Standardized SheetHeader with circular close button
 * - Sliding Apple Segmented Pickers for Size & Leverage
 * - 2-up Key Impact callout tiles (Position Size + Liquidation / Shares + Payout)
 * - Grouped inset detail card for fees, funding, OI cap, and settlement rule
 */
export function SizeSheet({
  open,
  onClose,
  progress,
  card,
  price,
  prefs,
  onDone,
  mirrorContext,
  onExecuteMirror,
}: {
  open: boolean;
  onClose: () => void;
  progress: MotionValue<number>;
  card: FeedCard | null;
  price: PythPriceSnapshot | undefined;
  prefs: TradePrefs;
  onDone: (next: TradePrefs) => void;
  mirrorContext?: MirrorContext | null;
  onExecuteMirror?: (next: TradePrefs, side: "left" | "right") => void;
}) {
  const [draft, setDraft] = useState(prefs);
  useEffect(() => {
    if (open) setDraft(prefs);
  }, [open, prefs]);

  const { slippageBps } = useSettings().settings;
  const isPerp = card?.kind === "perp";
  const rows =
    card?.kind === "perp"
      ? perpOrderDetails(card, price, draft.sizeUsd, draft.leverage)
      : card?.kind === "prediction"
        ? predictionOrderDetails(card, draft.sizeUsd, slippageBps)
        : [];

  // Pull the 2 highest-signal summary stats into top Apple-style callout tiles.
  const highlightLabels = isPerp ? ["position size", "liquidation"] : ["shares", "payout if right"];
  const highlights = highlightLabels
    .map((key) => rows.find((r) => r.label.toLowerCase().includes(key)))
    .filter((r): r is NonNullable<typeof r> => Boolean(r));
  const remainingRows = rows.filter((r) => !highlights.includes(r));

  const mirrorUp = mirrorContext?.side === "right";
  const mirrorActionLabel = mirrorContext
    ? isPerp
      ? `${mirrorUp ? "Long" : "Short"} ${card.symbol} · $${draft.sizeUsd} · ${draft.leverage}x`
      : `Buy ${mirrorUp ? "Yes" : "No"} · $${draft.sizeUsd}`
    : null;

  const title = mirrorContext
    ? mirrorContext.mode === "mirror"
      ? "Mirror Trade"
      : "Fade Trade"
    : isPerp
      ? `${card.symbol} Trade Size`
      : "Trade Size";

  return (
    <Sheet open={open} onClose={onClose} heightFraction={HEIGHT_FRACTION} progress={progress} label="size">
      <SheetHeader
        title={title}
        subtitle={card ? (isPerp ? "Applied as your default swipe size" : card.question) : undefined}
        onClose={onClose}
      />

      <div className="flex min-h-0 flex-1 flex-col px-2 pb-2">
        {mirrorContext && (
          <div className="inset-group mb-1.5 px-2 py-1.25">
            <p className="text-[11px] font-semibold tracking-[0.04em] text-accent uppercase">
              {`${mirrorContext.mode === "mirror" ? "Mirroring" : "Fading"} · Your own size & leverage`}
            </p>
            <p className="mt-0.5 text-[13px] text-muted">{mirrorContext.entryLabel}</p>
          </div>
        )}

        <div className="flex flex-col gap-1.5">
          <SegmentedPicker
            label="Collateral Size"
            options={SIZE_CHIPS_USD}
            value={draft.sizeUsd}
            onChange={(sizeUsd) => setDraft({ ...draft, sizeUsd })}
            format={(s) => `$${s}`}
          />
          {isPerp && (
            <SegmentedPicker
              label="Leverage"
              options={LEVERAGE_CHIPS}
              value={draft.leverage}
              onChange={(leverage) => setDraft({ ...draft, leverage })}
              format={(l) => `${l}x`}
            />
          )}
        </div>

        <ScrollArea className="mt-2 flex-1">
          <div className="flex flex-col gap-1.5 pb-1">
            {highlights.length > 0 && (
              <div className="grid grid-cols-2 gap-1">
                {highlights.map((h) => (
                  <div key={h.label} className="inset-group px-1.75 py-1.25">
                    <p className="text-[11px] font-semibold tracking-[0.03em] text-muted uppercase">{h.label}</p>
                    <p className="mt-0.5 text-[14px] font-bold text-text tabular-nums">{h.value}</p>
                  </div>
                ))}
              </div>
            )}
            <Details rows={remainingRows} />
          </div>
        </ScrollArea>

        {mirrorContext && onExecuteMirror ? (
          <Pressable
            className={`mt-1.5 h-[50px] w-full shrink-0 rounded-full text-[15px] font-semibold ${
              mirrorUp ? "bg-long text-on-long" : "bg-short text-white"
            }`}
            style={{ boxShadow: "inset 0 1px 0 rgb(255 255 255 / 0.25)" }}
            onClick={() => onExecuteMirror(draft, mirrorContext.side)}
          >
            {mirrorActionLabel}
          </Pressable>
        ) : (
          <Pressable
            className="mt-1.5 h-[50px] w-full shrink-0 rounded-full bg-accent text-[15px] font-semibold text-on-accent"
            style={{ boxShadow: "inset 0 1px 0 rgb(255 255 255 / 0.25)" }}
            onClick={() => onDone(draft)}
          >
            Save Defaults
          </Pressable>
        )}
      </div>
    </Sheet>
  );
}
