"use client";

import type { PythPriceSnapshot } from "@flick/sdk";
import { ArrowLeft, ArrowRight, ArrowUp } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { SpotResponse } from "@/app/api/spot/route";
import type { AssetSymbol } from "@/lib/assets";
import { headline, rankRound, sinceSeen, type SeenRecord } from "@/lib/feed-order";
import type { FeedCard as FeedCardData, MarketSymbol } from "@/lib/feed-types";
import type { PositionItem } from "@/lib/prediction-positions";
import { safeStorage } from "@/lib/storage";

import { DesktopControls } from "./desktop-controls";
import { FeedCard } from "./feed-card";
import { SwipeCard, type SwipeCardHandle, type SwipeDirection } from "./swipe-card";

const DEPTH = 3;
/** New markets from a refresh are spaced this many cards apart in the queue. */
const NEW_CARD_SPACING = 3;
const HINT_ORDER: readonly SwipeDirection[] = ["right", "left", "up"];
const HINT_STEP_MS = 2200;
/** Vertical wheel / trackpad travel that skips a card, and the quiet time that ends one gesture. */
const WHEEL_SKIP_PX = 60;
const WHEEL_IDLE_MS = 350;
const HINT_ICONS = { right: ArrowRight, left: ArrowLeft, up: ArrowUp } as const;

interface Slot {
  key: string;
  card: FeedCardData;
}

/** A queued card by id; the card itself is looked up fresh at render so its numbers stay live. */
interface QueueEntry {
  key: string;
  id: string;
}

const SEEN_KEY = "flick_seen_v1";
const SEEN_MAX = 200;

function loadSeen(): Map<string, SeenRecord> {
  try {
    return new Map(Object.entries(JSON.parse(safeStorage.get(SEEN_KEY) ?? "{}") as Record<string, SeenRecord>));
  } catch {
    return new Map();
  }
}

function saveSeen(seen: Map<string, SeenRecord>): void {
  const recent = [...seen.entries()].sort((a, b) => b[1].at - a[1].at).slice(0, SEEN_MAX);
  safeStorage.set(SEEN_KEY, JSON.stringify(Object.fromEntries(recent)));
}

const LABELS = {
  perp: { right: "long", left: "short" },
  prediction: { right: "yes", left: "no" },
} as const;

/**
 * The swipe stack: the top card plus the next two, mounted ahead of time. A committed card
 * moves to an `exiting` list and keeps its own spring running while the next card is already
 * live, so input is never locked during an exit.
 *
 * The order is not a loop: each round of the inventory is ranked (`lib/feed-order.ts`, MMR) from
 * what the user has seen, what changed since, what closes soon and what they hold, and the next
 * round is built when this one runs low. "Seen" persists across visits, so a returning user
 * leads with what moved.
 */
export function CardStack({
  cards,
  prices,
  spot,
  positions,
  sizeUsd,
  leverage,
  onOpenSize,
  onOpenMarket,
  interactive,
  onTradeIntent,
  commitRef,
  tutorial,
  onTutorialDone,
  pinnedCardId,
  sharedByLabel,
}: {
  cards: readonly FeedCardData[];
  prices: Partial<Record<MarketSymbol, PythPriceSnapshot>>;
  /** Latest Pyth price per listed asset, for prediction cards. */
  spot: SpotResponse;
  /** The wallet's positions: held assets rank higher and show on their cards. */
  positions: readonly PositionItem[];
  sizeUsd: number;
  leverage: number;
  /** Long press or size line on the top card. */
  onOpenSize: (card: FeedCardData) => void;
  /** Tap on a perp card's chart. */
  onOpenMarket: (card: FeedCardData) => void;
  /** False while a sheet is up: arrow keys must not swipe the card underneath. */
  interactive: boolean;
  /**
   * A left/right swipe, key or button on `card`. Nothing trades yet: the card springs back and
   * the feed asks for confirmation (and a wallet or funds when missing).
   */
  onTradeIntent: (card: FeedCardData, direction: "left" | "right") => void;
  /** Filled with `commit(direction)`: flies the top card out once its trade is confirmed. */
  commitRef: React.RefObject<{ commit: (direction: "left" | "right") => void } | null>;
  /** Show the 3-step gesture tutorial on the first card. */
  tutorial: boolean;
  /** First real swipe: the tutorial is never shown again. */
  onTutorialDone: () => void;
  /** Optional card id from a shared deep link (`?card=`) pinned to slot 0 on first load. */
  pinnedCardId?: string | null;
  /** Optional referrer badge (`?ref=`) shown on the pinned card. */
  sharedByLabel?: string | null;
}) {
  const [index, setIndex] = useState(0);
  const [queue, setQueue] = useState<QueueEntry[]>([]);
  const seen = useRef<Map<string, SeenRecord>>(new Map());
  const lap = useRef(0);
  const lastPinnedId = useRef<string | null>(null);
  useEffect(() => {
    seen.current = loadSeen();
  }, []);

  const byId = useMemo(() => new Map(cards.map((c) => [c.id, c])), [cards]);
  const held = useMemo(() => new Set<AssetSymbol>(positions.map((p) => p.title as AssetSymbol)), [positions]);
  const valueOf = useCallback(
    (card: FeedCardData) => headline(card, card.kind === "perp" ? prices[card.symbol]?.priceUsd : undefined),
    [prices]
  );
  const pricesRef = useRef(valueOf);
  pricesRef.current = valueOf;

  // Drop queued cards that left the inventory (expired or resolved markets).
  useEffect(() => {
    setQueue((q) => [...q.slice(0, index), ...q.slice(index).filter((e) => byId.has(e.id))]);
  }, [byId, index]);

  // Markets that appear in a refresh join ahead of the current card. If the feed started with
  // perps-only (e.g. transient pm-AMM failure on first load) and prediction markets just arrived,
  // immediately replace the upcoming queue right after the top card so the user sees them next
  // instead of looping through queued perps.
  const known = useRef<Set<string> | null>(null);
  const hadPredictions = useRef(false);
  useEffect(() => {
    if (cards.length === 0) return;
    const nowHasPredictions = cards.some((c) => c.kind === "prediction");
    if (known.current === null) {
      known.current = new Set(cards.map((c) => c.id));
      hadPredictions.current = nowHasPredictions;
      return;
    }
    const fresh = cards.filter((c) => !known.current!.has(c.id));
    for (const c of cards) known.current.add(c.id);
    if (fresh.length === 0) return;
    const l = lap.current++;

    if (!hadPredictions.current && nowHasPredictions) {
      hadPredictions.current = true;
      const now = Date.now() / 1000;
      const round = rankRound(cards, {
        now,
        seen: seen.current,
        held,
        valueOf: pricesRef.current,
      });
      setQueue((q) => {
        const current = q[index];
        const rest = round.filter((c) => c.id !== current?.id);
        return [...q.slice(0, index + 1), ...rest.map((c) => ({ key: `${c.id}#${l}`, id: c.id }))];
      });
      return;
    }

    hadPredictions.current = hadPredictions.current || nowHasPredictions;
    setQueue((q) => {
      const ahead = q.slice(index + DEPTH);
      fresh.forEach((c, i) => ahead.splice(Math.min(ahead.length, i * NEW_CARD_SPACING), 0, { key: `${c.id}#${l}`, id: c.id }));
      return [...q.slice(0, index + DEPTH), ...ahead];
    });
    // Only a change in the inventory should insert; the current index is read, not tracked.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cards]);

  // If a new pinnedCardId arrives (deep link or user just created a market), bring it to the top immediately.
  useEffect(() => {
    if (!pinnedCardId || pinnedCardId === lastPinnedId.current) return;
    if (!byId.has(pinnedCardId)) return;
    lastPinnedId.current = pinnedCardId;
    setQueue((q) => {
      if (q.length === 0) return q;
      if (q[index]?.id === pinnedCardId) return q;
      const before = q.slice(0, index);
      const after = q.slice(index).filter((e) => e.id !== pinnedCardId);
      return [...before, { key: `${pinnedCardId}#pin${Date.now()}`, id: pinnedCardId }, ...after];
    });
  }, [pinnedCardId, byId, index]);

  // Keep at least two screens of cards queued: append a freshly ranked round when it runs low.
  useEffect(() => {
    if (cards.length === 0 || queue.length - index > DEPTH + 1) return;
    const previous = queue.length > 0 ? byId.get(queue[queue.length - 1]!.id) : undefined;
    const now = Date.now() / 1000;
    // Cards still queued will have been seen by the time this round shows: rank as if they were.
    const projected = new Map(seen.current);
    for (const e of queue.slice(index)) {
      const card = byId.get(e.id);
      const value = card ? pricesRef.current(card) : null;
      if (card && value !== null) projected.set(card.id, { at: now, value });
    }
    const round = rankRound(cards, {
      now,
      seen: projected,
      held,
      valueOf: pricesRef.current,
      previous,
    });
    // Pin a shared deep-linked card to slot 0 on the initial round.
    if (pinnedCardId && lastPinnedId.current !== pinnedCardId) {
      const matchIdx = round.findIndex((c) => c.id === pinnedCardId);
      if (matchIdx > 0) {
        const [pinned] = round.splice(matchIdx, 1);
        if (pinned) round.unshift(pinned);
      }
      if (matchIdx >= 0) lastPinnedId.current = pinnedCardId;
    }
    // Never the same card twice in a row across a round boundary.
    if (round.length > 1 && previous && round[0]!.id === previous.id) round.push(round.shift()!);
    const l = lap.current++;
    setQueue((q) => [...q, ...round.map((c) => ({ key: `${c.id}#${l}`, id: c.id }))]);
  }, [cards, queue, index, byId, held, pinnedCardId]);
  const [exiting, setExiting] = useState<Slot[]>([]);
  const top = useRef<SwipeCardHandle>(null);
  useEffect(() => {
    commitRef.current = { commit: (direction) => top.current?.fling(direction, true) };
  }, [commitRef]);
  const [hintStep, setHintStep] = useState(0);
  const tutorialOn = tutorial && index === 0 && interactive;

  useEffect(() => {
    if (!tutorialOn) return;
    const timer = setInterval(() => setHintStep((s) => (s + 1) % HINT_ORDER.length), HINT_STEP_MS);
    return () => clearInterval(timer);
  }, [tutorialOn]);

  const visible: Slot[] = queue
    .slice(index, index + DEPTH)
    .flatMap((e) => {
      const card = byId.get(e.id);
      return card ? [{ key: e.key, card }] : [];
    });
  const topSlot = visible[0];
  const topPaused = (slot: Slot | undefined) =>
    slot?.card.kind === "perp" && (prices[slot.card.symbol]?.isPaused ?? true);

  const commitTop = useCallback(
    (slot: Slot) => {
      setExiting((prev) => [...prev, slot]);
      setIndex((i) => i + 1);
      const value = pricesRef.current(slot.card);
      if (value !== null) {
        seen.current.set(slot.card.id, { at: Date.now() / 1000, value });
        saveSeen(seen.current);
      }
      if (tutorial) onTutorialDone();
    },
    [tutorial, onTutorialDone]
  );

  const removeExited = useCallback((key: string) => {
    setExiting((prev) => prev.filter((s) => s.key !== key));
  }, []);

  useEffect(() => {
    if (!interactive) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
      // Up and down both mean "next" (swipe up = skip), as on TikTok's desktop feed.
      const direction = ({ ArrowRight: "right", ArrowLeft: "left", ArrowUp: "up", ArrowDown: "up" } as const)[
        e.key as "ArrowRight" | "ArrowLeft" | "ArrowUp" | "ArrowDown"
      ];
      if (!direction) return;
      e.preventDefault();
      top.current?.fling(direction);
    };
    // Trackpad two-finger swipes and mouse wheels arrive as wheel events. A trackpad flick fires
    // dozens of them (momentum), so: add up vertical delta, skip once past WHEEL_SKIP_PX, then
    // ignore wheel input until it has been quiet for WHEEL_IDLE_MS. Sideways scrolling never
    // trades: a long or short always needs a deliberate drag, key or button.
    let acc = 0;
    let locked = false;
    let idle: ReturnType<typeof setTimeout> | undefined;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey) return; // pinch-zoom
      e.preventDefault();
      clearTimeout(idle);
      idle = setTimeout(() => {
        acc = 0;
        locked = false;
      }, WHEEL_IDLE_MS);
      if (locked || Math.abs(e.deltaY) < Math.abs(e.deltaX)) return;
      // deltaMode 1 = lines (classic mouse wheels): roughly 40 px each.
      acc += e.deltaMode === 1 ? e.deltaY * 40 : e.deltaY;
      if (acc > WHEEL_SKIP_PX) {
        locked = true;
        top.current?.fling("up");
      } else if (acc < -WHEEL_SKIP_PX) {
        locked = true; // there is no previous card; swallow the gesture
      }
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("wheel", onWheel);
      clearTimeout(idle);
    };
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
        onCommit={() => commitTop(slot)}
        onExited={() => removeExited(slot.key)}
        onLongPress={() => onOpenSize(card)}
        // Every left/right goes through the confirmation; only a confirmed trade flies the card.
        tradeBlocked
        onTradeBlocked={(direction) => {
          if (tutorialOn) onTutorialDone();
          onTradeIntent(card, direction);
        }}
        hint={tutorialOn && depth === 0 && !isExiting ? (HINT_ORDER[hintStep] ?? null) : null}
      >
        <FeedCard
          card={card}
          price={card.kind === "perp" ? prices[card.symbol] : undefined}
          spotUsd={
            card.kind === "prediction" && card.symbol
              ? (spot[card.symbol]?.priceUsd ?? prices[card.symbol as MarketSymbol]?.priceUsd)
              : undefined
          }
          active={depth === 0 && !isExiting}
          since={sinceSeen(card, seen.current.get(card.id), Date.now() / 1000, valueOf(card))}
          position={positions.find((p) =>
            card.kind === "perp" ? p.kind === "perp" && p.marketId === card.marketId : p.pmAmmMarketPda === card.marketPda
          )}
          sizeUsd={sizeUsd}
          leverage={leverage}
          onSizePress={() => onOpenSize(card)}
          onOpen={() => onOpenMarket(card)}
          sharedBy={card.id === pinnedCardId ? sharedByLabel : null}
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
          kind={topSlot.card.kind}
          labels={LABELS[topSlot.card.kind]}
          yesCents={topSlot.card.kind === "prediction" ? Math.round(topSlot.card.probYes * 100) : undefined}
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
