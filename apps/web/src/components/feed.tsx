"use client";

// First: the SDK calls `Buffer.from` at module load, so the global must exist before any SDK import.
import "@/lib/buffer-polyfill";

import { motion, useMotionValue, useMotionValueEvent, useTransform } from "framer-motion";
import { useCallback, useRef, useState } from "react";

import { useFeed } from "@/hooks/use-feed";
import { useLivePrices } from "@/hooks/use-live-prices";
import { useTradePrefs } from "@/hooks/use-trade-prefs";
import type { FeedCard } from "@/lib/feed-types";
import { FEED_SCALE_UNDER_SHEET } from "@/lib/physics";

import { CardStack } from "./card-stack";
import { PositionsSheet } from "./positions-sheet";
import { SizeSheet } from "./size-sheet";
import { SkeletonCard } from "./skeleton-card";
import { TopBar } from "./top-bar";

type OpenSheet = "size" | "positions" | null;

/**
 * The feed screen and its two sheets. Shows the skeleton until both the card list and the first
 * live prices are in, so a perp card never renders a placeholder price. While a sheet is up the
 * feed scales to 0.94 and rounds its top corners, driven by the sheet's progress every frame.
 */
export function Feed() {
  const cards = useFeed();
  const prices = useLivePrices();
  const [prefs, setPrefs] = useTradePrefs();
  const [sheet, setSheet] = useState<OpenSheet>(null);
  // The size sheet keeps showing its card while it animates closed.
  const [sizeCard, setSizeCard] = useState<FeedCard | null>(null);
  const ready = cards !== null && Object.keys(prices).length > 0;

  const progress = useMotionValue(0);
  const scale = useTransform(progress, [0, 1], [1, FEED_SCALE_UNDER_SHEET]);
  const main = useRef<HTMLElement>(null);
  // Radius is a step, not an animation: on as soon as the feed starts to shrink, off at rest.
  useMotionValueEvent(progress, "change", (p) => {
    if (main.current) main.current.style.borderRadius = p > 0.001 ? "24px 24px 0 0" : "0";
  });

  const openSize = useCallback((card: FeedCard) => {
    setSizeCard(card);
    setSheet("size");
  }, []);
  const close = useCallback(() => setSheet(null), []);

  return (
    <>
      <motion.main ref={main} className="h-dvh overflow-hidden bg-bg" style={{ scale }}>
        <TopBar positionCount={0} onPositionsPress={() => setSheet("positions")} />
        <div className="feed-frame mx-auto max-w-feed">
          {ready ? (
            <CardStack
              cards={cards}
              prices={prices}
              sizeUsd={prefs.sizeUsd}
              leverage={prefs.leverage}
              onOpenSize={openSize}
              interactive={sheet === null}
            />
          ) : (
            <SkeletonCard />
          )}
        </div>
      </motion.main>
      <SizeSheet
        open={sheet === "size"}
        onClose={close}
        progress={progress}
        card={sizeCard}
        price={sizeCard?.kind === "perp" ? prices[sizeCard.symbol] : undefined}
        prefs={prefs}
        onDone={(next) => {
          setPrefs(next);
          close();
        }}
      />
      <PositionsSheet open={sheet === "positions"} onClose={close} progress={progress} />
    </>
  );
}
