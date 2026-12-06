"use client";

import {
  computeLiquidationPriceUsd,
  estimatePredictionMaxPayoutUsd,
  LEVERAGE_CHIPS,
  SIZE_CHIPS_USD,
  type PythPriceSnapshot,
} from "@flick/sdk";
import type { MotionValue } from "framer-motion";
import { useEffect, useState } from "react";

import type { TradePrefs } from "@/hooks/use-trade-prefs";
import type { FeedCard } from "@/lib/feed-types";

import { Pressable } from "./pressable";
import { Sheet } from "./sheet";

const HEIGHT_FRACTION = 0.4;

function usd(v: number): string {
  const digits = v >= 10_000 ? 0 : 2;
  return v.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: digits, maximumFractionDigits: digits });
}

function Chip({ selected, onPress, children }: { selected: boolean; onPress: () => void; children: string }) {
  return (
    <Pressable
      aria-pressed={selected}
      onClick={onPress}
      className={`h-5 flex-1 rounded-full text-label font-medium uppercase ${
        selected ? "bg-text text-bg" : "border border-border text-text"
      }`}
    >
      {children}
    </Pressable>
  );
}

/**
 * Size sheet (docs/ui.md c): size chips, leverage chips on perps, one line from SDK math, done.
 * Edits stay local until "done", so dismissing the sheet discards them.
 */
export function SizeSheet({
  open,
  onClose,
  progress,
  card,
  price,
  prefs,
  onDone,
}: {
  open: boolean;
  onClose: () => void;
  progress: MotionValue<number>;
  /** The card the sheet was opened from; decides leverage and the info line. */
  card: FeedCard | null;
  price: PythPriceSnapshot | undefined;
  prefs: TradePrefs;
  onDone: (next: TradePrefs) => void;
}) {
  const [draft, setDraft] = useState(prefs);
  useEffect(() => {
    if (open) setDraft(prefs);
  }, [open, prefs]);

  const isPerp = card?.kind === "perp";
  let line = "";
  if (card?.kind === "perp" && price && price.priceUsd > 0) {
    const long = computeLiquidationPriceUsd(price.priceUsd, draft.leverage, true);
    const short = computeLiquidationPriceUsd(price.priceUsd, draft.leverage, false);
    line = `liquidation ${usd(long)} long · ${usd(short)} short`;
  } else if (card?.kind === "prediction") {
    const yes = estimatePredictionMaxPayoutUsd(draft.sizeUsd, "yes", card.probYes);
    const no = estimatePredictionMaxPayoutUsd(draft.sizeUsd, "no", card.probYes);
    line = `max payout ${usd(yes)} yes · ${usd(no)} no`;
  }

  return (
    <Sheet open={open} onClose={onClose} heightFraction={HEIGHT_FRACTION} progress={progress} label="size">
      <div className="flex flex-1 flex-col px-2 pb-2">
        <div className="flex gap-1">
          {SIZE_CHIPS_USD.map((s) => (
            <Chip key={s} selected={draft.sizeUsd === s} onPress={() => setDraft({ ...draft, sizeUsd: s })}>
              {`$${s}`}
            </Chip>
          ))}
        </div>
        {isPerp && (
          <div className="mt-2 flex gap-1">
            {LEVERAGE_CHIPS.map((l) => (
              <Chip key={l} selected={draft.leverage === l} onPress={() => setDraft({ ...draft, leverage: l })}>
                {`${l}x`}
              </Chip>
            ))}
          </div>
        )}
        <p className="mt-3 h-2.5 text-body text-muted">{line}</p>
        <Pressable
          className="mt-auto h-6 w-full rounded-full bg-accent text-body font-semibold text-bg"
          onClick={() => onDone(draft)}
        >
          done
        </Pressable>
      </div>
    </Sheet>
  );
}
