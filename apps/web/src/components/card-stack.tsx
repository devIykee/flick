"use client";

import type { PythPriceSnapshot } from "@flick/sdk";

import type { FeedCard as FeedCardData, MarketSymbol } from "@/lib/feed-types";

import { FeedCard } from "./feed-card";

const DEPTH = 3;
const BEHIND_SCALE = 0.95;

/**
 * The current card plus the next two, mounted so they are laid out and painted before they are
 * needed. Cards behind sit at 0.95 scale under the top one.
 */
export function CardStack({
  cards,
  index,
  prices,
  sizeUsd,
  leverage,
}: {
  cards: readonly FeedCardData[];
  index: number;
  prices: Partial<Record<MarketSymbol, PythPriceSnapshot>>;
  sizeUsd: number;
  leverage: number;
}) {
  const visible = cards.slice(index, index + DEPTH);
  return (
    <div className="relative h-full">
      {visible.map((card, depth) => (
        <div
          key={card.id}
          className="absolute inset-0"
          aria-hidden={depth > 0}
          style={{ zIndex: DEPTH - depth, transform: depth > 0 ? `scale(${BEHIND_SCALE})` : undefined }}
        >
          <FeedCard card={card} price={card.kind === "perp" ? prices[card.symbol] : undefined} sizeUsd={sizeUsd} leverage={leverage} />
        </div>
      ))}
    </div>
  );
}
