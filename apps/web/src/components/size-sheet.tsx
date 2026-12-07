"use client";

import { LEVERAGE_CHIPS, SIZE_CHIPS_USD, type PythPriceSnapshot } from "@flick/sdk";
import type { MotionValue } from "framer-motion";
import { useEffect, useState } from "react";

import type { TradePrefs } from "@/hooks/use-trade-prefs";
import type { FeedCard } from "@/lib/feed-types";
import { perpOrderDetails, predictionOrderDetails } from "@/lib/trade-details";

import { Details } from "./details";
import { Pressable } from "./pressable";
import { ScrollArea } from "./scroll-area";
import { useSettings } from "./settings-provider";
import { Sheet } from "./sheet";

const HEIGHT_FRACTION = 0.72;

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

export interface MirrorContext {
  mode: "mirror" | "fade";
  side: "left" | "right";
  trader: string;
  entryLabel: string;
}

/**
 * Size sheet (docs/ui.md c): size chips, leverage chips on perps, then every number behind the
 * trade at the chosen size (fill, liquidation, fees, funding, open interest; or shares, payout,
 * the exact resolution rule), then done. When opened via Mirror / Fade from a trader or take,
 * shows the leader's entry delta honestly and lets the follower execute at their own size/leverage.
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
  /** The card the sheet was opened from; decides leverage and the info line. */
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

  const mirrorUp = mirrorContext?.side === "right";
  const mirrorActionLabel = mirrorContext
    ? isPerp
      ? `${mirrorUp ? "long" : "short"} ${card.symbol} · $${draft.sizeUsd} · ${draft.leverage}x`
      : `buy ${mirrorUp ? "yes" : "no"} · $${draft.sizeUsd}`
    : null;

  return (
    <Sheet open={open} onClose={onClose} heightFraction={HEIGHT_FRACTION} progress={progress} label="size">
      <div className="flex min-h-0 flex-1 flex-col px-2 pb-2">
        {mirrorContext && (
          <div className="mb-1.5 rounded-card border border-border bg-bg/60 px-1.5 py-1">
            <p className="text-label font-semibold text-accent uppercase">
              {`${mirrorContext.mode === "mirror" ? "mirroring" : "fading"} · your own size & leverage`}
            </p>
            <p className="mt-0.5 text-label text-muted">{mirrorContext.entryLabel}</p>
          </div>
        )}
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
        <ScrollArea className="mt-2 flex-1">
          <Details rows={rows} />
        </ScrollArea>
        {mirrorContext && onExecuteMirror ? (
          <Pressable
            className={`mt-2 h-6 w-full shrink-0 rounded-full text-body font-semibold text-on-media ${
              mirrorUp ? "bg-long" : "bg-short"
            }`}
            onClick={() => onExecuteMirror(draft, mirrorContext.side)}
          >
            {mirrorActionLabel}
          </Pressable>
        ) : (
          <Pressable
            className="mt-2 h-6 w-full shrink-0 rounded-full bg-accent text-body font-semibold text-on-accent"
            onClick={() => onDone(draft)}
          >
            done
          </Pressable>
        )}
      </div>
    </Sheet>
  );
}
