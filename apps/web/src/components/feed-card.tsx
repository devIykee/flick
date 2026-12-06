"use client";

import NumberFlow, { type Format } from "@number-flow/react";
import type { PythPriceSnapshot } from "@flick/sdk";

import type { FeedCard as FeedCardData } from "@/lib/feed-types";
import { priceFormat, resolvesLabel, sizeLabel } from "@/lib/format";

import { BigNumber } from "./big-number";
import { Pressable } from "./pressable";
import { SentimentBar } from "./sentiment-bar";
import { Sparkline } from "./sparkline";

const PERCENT_0: Format = { style: "percent", maximumFractionDigits: 0 };
const CHANGE: Format = {
  style: "percent",
  signDisplay: "always",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
};

/**
 * One market card, laid out top to bottom exactly as docs/ui.md lists it. The number + sparkline
 * block is centred in the space the header and footer leave, so 1-line and 2-line titles both
 * balance. Every line has a fixed height so live updates and "price paused" never reflow.
 */
export function FeedCard({
  card,
  price,
  sizeUsd,
  leverage,
  onSizePress,
}: {
  card: FeedCardData;
  /** Live gated price for perp cards; ignored for predictions. */
  price: PythPriceSnapshot | undefined;
  sizeUsd: number;
  leverage: number;
  /** Opens the size sheet. */
  onSizePress: () => void;
}) {
  const isPerp = card.kind === "perp";
  const paused = isPerp && (price?.isPaused ?? true);
  const live = price?.priceUsd ?? 0;

  return (
    <article className="flex h-full flex-col rounded-card border border-border bg-surface p-3">
      <span className="inline-flex h-3 items-center self-start rounded-full border border-border px-1 text-label font-medium text-muted uppercase">
        {isPerp ? "perp" : "predict"}
      </span>
      <h2 className="mt-2 text-title font-semibold text-balance">{isPerp ? card.symbol : card.question}</h2>

      <div className="flex flex-1 flex-col justify-center py-3">
        {isPerp ? (
          <BigNumber value={live} format={priceFormat(card.open24hUsd ?? live)} paused={paused} />
        ) : (
          <BigNumber value={card.probYes} format={PERCENT_0} paused={false} />
        )}
        <div className="mt-1 h-2.5 text-body text-muted">
          {!isPerp ? (
            resolvesLabel(card.expiryTs)
          ) : paused ? (
            "price paused"
          ) : card.open24hUsd === null ? null : (
            <NumberFlow
              value={(live - card.open24hUsd) / card.open24hUsd}
              format={CHANGE}
              locales="en-US"
              prefix="24h "
            />
          )}
        </div>
        <div className="mt-4">
          <Sparkline points={isPerp && !paused && card.sparkline.length > 0 ? [...card.sparkline, live] : card.sparkline} />
        </div>
      </div>

      <div>
        <SentimentBar pct={card.sentimentPct} kind={card.kind} />
        <Pressable
          className="mt-3 h-6 w-full rounded-full border border-border text-body font-medium"
          // The size line is its own control: pressing it must not start a card drag.
          onPointerDown={(e) => e.stopPropagation()}
          onClick={onSizePress}
        >
          {sizeLabel(sizeUsd, isPerp ? leverage : null)}
        </Pressable>
      </div>
    </article>
  );
}
