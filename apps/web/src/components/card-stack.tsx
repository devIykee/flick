"use client";

import type { PythPriceSnapshot } from "@flick/sdk";
import { useCallback, useEffect, useRef, useState } from "react";

import type { FeedCard as FeedCardData, MarketSymbol } from "@/lib/feed-types";

import { DesktopControls } from "./desktop-controls";
import { FeedCard } from "./feed-card";
import { SwipeCard, type SwipeCardHandle, type SwipeDirection } from "./swipe-card";

const DEPTH = 3;

interface Slot {
  key: string;
  card: FeedCardData;
}

const LABELS = {
  perp: { right: "long", left: "short" },
  prediction: { right: "yes", left: "no" },
} as const;

/**
 * The swipe stack: the top card plus the next two, mounted ahead of time. A committed card
 * moves to an `exiting` list and keeps its own spring running while the next card is already
 * live, so input is never locked during an exit. The list loops.
 */
export function CardStack({
  cards,
  prices,
  sizeUsd,
  leverage,
  onSwipe,
  onOpenSize,
  interactive,
}: {
  cards: readonly FeedCardData[];
  prices: Partial<Record<MarketSymbol, PythPriceSnapshot>>;
  sizeUsd: number;
  leverage: number;
  /** A committed swipe on `card`. Trading hooks in here. */
  onSwipe?: (card: FeedCardData, direction: SwipeDirection) => void;
  /** Long press or size line on the top card. */
  onOpenSize: (card: FeedCardData) => void;
  /** False while a sheet is up: arrow keys must not swipe the card underneath. */
  interactive: boolean;
}) {
  const [index, setIndex] = useState(0);
  const [exiting, setExiting] = useState<Slot[]>([]);
  const top = useRef<SwipeCardHandle>(null);

  const n = cards.length;
  const visible: Slot[] = Array.from({ length: Math.min(DEPTH, n) }, (_, depth) => {
    const p = index + depth;
    // Keys carry the lap so a card that comes round again is a fresh instance.
    return { key: `${cards[p % n]!.id}#${Math.floor(p / n)}`, card: cards[p % n]! };
  });
  const topSlot = visible[0];
  const topPaused = (slot: Slot | undefined) =>
    slot?.card.kind === "perp" && (prices[slot.card.symbol]?.isPaused ?? true);

  const commitTop = useCallback(
    (slot: Slot, direction: SwipeDirection) => {
      setExiting((prev) => [...prev, slot]);
      setIndex((i) => i + 1);
      onSwipe?.(slot.card, direction);
    },
    [onSwipe]
  );

  const removeExited = useCallback((key: string) => {
    setExiting((prev) => prev.filter((s) => s.key !== key));
  }, []);

  useEffect(() => {
    if (!interactive) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
      const direction = ({ ArrowRight: "right", ArrowLeft: "left", ArrowUp: "up" } as const)[
        e.key as "ArrowRight" | "ArrowLeft" | "ArrowUp"
      ];
      if (!direction) return;
      e.preventDefault();
      top.current?.fling(direction);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [interactive]);

  const render = (slot: Slot, depth: number, isExiting: boolean) => {
    const card = slot.card;
    return (
      <SwipeCard
        key={slot.key}
        ref={depth === 0 && !isExiting ? top : undefined}
        depth={depth}
        exiting={isExiting}
        horizontalEnabled={!topPaused(slot)}
        labels={LABELS[card.kind]}
        onCommit={(direction) => commitTop(slot, direction)}
        onExited={() => removeExited(slot.key)}
        onLongPress={() => onOpenSize(card)}
      >
        <FeedCard
          card={card}
          price={card.kind === "perp" ? prices[card.symbol] : undefined}
          sizeUsd={sizeUsd}
          leverage={leverage}
          onSizePress={() => onOpenSize(card)}
        />
      </SwipeCard>
    );
  };

  return (
    <>
      <div className="relative h-full">
        {/* One flat list: React scopes keys per array, so a card moving from `visible` to
            `exiting` must stay in the same array to keep its instance and running spring. */}
        {[...exiting.map((slot) => render(slot, 0, true)), ...visible.map((slot, depth) => render(slot, depth, false))]}
      </div>
      {topSlot && (
        <DesktopControls
          labels={LABELS[topSlot.card.kind]}
          horizontalEnabled={!topPaused(topSlot)}
          onPress={(direction) => top.current?.fling(direction)}
        />
      )}
    </>
  );
}
