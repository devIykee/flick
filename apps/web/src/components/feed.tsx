"use client";

// First: the SDK calls `Buffer.from` at module load, so the global must exist before any SDK import.
import "@/lib/buffer-polyfill";

import { useFeed } from "@/hooks/use-feed";
import { useLivePrices } from "@/hooks/use-live-prices";
import { DEFAULT_LEVERAGE, DEFAULT_SIZE_USD } from "@/lib/trade-defaults";

import { CardStack } from "./card-stack";
import { SkeletonCard } from "./skeleton-card";
import { TopBar } from "./top-bar";

/**
 * The feed screen. Shows the skeleton until both the card list and the first live prices are in,
 * so a perp card never renders a placeholder price.
 */
export function Feed() {
  const cards = useFeed();
  const prices = useLivePrices();
  const ready = cards !== null && Object.keys(prices).length > 0;

  return (
    <main className="h-dvh overflow-hidden">
      <TopBar positionCount={0} />
      <div className="feed-frame mx-auto max-w-feed">
        {ready ? (
          <CardStack cards={cards} prices={prices} sizeUsd={DEFAULT_SIZE_USD} leverage={DEFAULT_LEVERAGE} />
        ) : (
          <SkeletonCard />
        )}
      </div>
    </main>
  );
}
