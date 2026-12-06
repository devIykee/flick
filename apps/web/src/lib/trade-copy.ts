import type { SwipeDirection } from "@/components/swipe-card";

import type { FeedCard } from "./feed-types";

/** Toast copy for a swipe, per docs/ui.md: `longing SOL · $10 · 5x` → `longed SOL · $10 · 5x`. */
export function tradeCopy(
  card: FeedCard,
  direction: Exclude<SwipeDirection, "up">,
  sizeUsd: number,
  leverage: number
): { pending: string; done: string } {
  if (card.kind === "perp") {
    const [ing, ed] = direction === "right" ? ["longing", "longed"] : ["shorting", "shorted"];
    const tail = `${card.symbol} · $${sizeUsd} · ${leverage}x`;
    return { pending: `${ing} ${tail}`, done: `${ed} ${tail}` };
  }
  const side = direction === "right" ? "yes" : "no";
  return { pending: `betting ${side} · $${sizeUsd}`, done: `bet ${side} · $${sizeUsd}` };
}
