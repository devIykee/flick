"use client";

import type { PythPriceSnapshot } from "@flick/sdk";
import { ArrowLeft, ArrowRight, ArrowUp } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import type { FeedCard as FeedCardData, MarketSymbol } from "@/lib/feed-types";

import { DesktopControls } from "./desktop-controls";
import { FeedCard } from "./feed-card";
import { SwipeCard, type SwipeCardHandle, type SwipeDirection } from "./swipe-card";

const DEPTH = 3;
const HINT_ORDER: readonly SwipeDirection[] = ["right", "left", "up"];
const HINT_STEP_MS = 2200;
const HINT_ICONS = { right: ArrowRight, left: ArrowLeft, up: ArrowUp } as const;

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
  tradeBlocked,
  onNeedFunds,
  tutorial,
  onTutorialDone,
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
  /** Not enough funds to trade at the current size: left/right return the card instead. */
  tradeBlocked: boolean;
  onNeedFunds: () => void;
  /** Show the 3-step gesture tutorial on the first card. */
  tutorial: boolean;
  /** First real swipe: the tutorial is never shown again. */
  onTutorialDone: () => void;
}) {
  const [index, setIndex] = useState(0);
  const [exiting, setExiting] = useState<Slot[]>([]);
  const top = useRef<SwipeCardHandle>(null);
  const [hintStep, setHintStep] = useState(0);
  const tutorialOn = tutorial && index === 0 && interactive;

  useEffect(() => {
    if (!tutorialOn) return;
    const timer = setInterval(() => setHintStep((s) => (s + 1) % HINT_ORDER.length), HINT_STEP_MS);
    return () => clearInterval(timer);
  }, [tutorialOn]);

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
      if (tutorial) onTutorialDone();
      onSwipe?.(slot.card, direction);
    },
    [onSwipe, tutorial, onTutorialDone]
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
        tradeBlocked={tradeBlocked}
        onTradeBlocked={onNeedFunds}
        hint={tutorialOn && depth === 0 && !isExiting ? (HINT_ORDER[hintStep] ?? null) : null}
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
        {tutorialOn && topSlot && <TutorialCaption direction={HINT_ORDER[hintStep] ?? "right"} kind={topSlot.card.kind} />}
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

const CAPTIONS = {
  perp: { right: "swipe right to go long", left: "swipe left to go short", up: "swipe up to skip" },
  prediction: { right: "swipe right for yes", left: "swipe left for no", up: "swipe up to skip" },
} as const;

/** The tutorial's step label, pinned over the card so it stays still while the card nudges. */
function TutorialCaption({ direction, kind }: { direction: SwipeDirection; kind: FeedCardData["kind"] }) {
  const Icon = HINT_ICONS[direction];
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-20 z-20 flex justify-center" aria-live="polite">
      <div className="material flex h-5 items-center gap-1 rounded-full px-2 text-body">
        <Icon size={20} strokeWidth={1.5} aria-hidden />
        {CAPTIONS[kind][direction]}
      </div>
    </div>
  );
}
