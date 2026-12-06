"use client";

import { useEffect, useState } from "react";

import type { FeedCard, FeedResponse } from "@/lib/feed-types";

const MAX_RETRY_MS = 30_000;

/**
 * Loads the card list once. The spec has no feed error screen, so a failed load keeps the
 * skeleton up and retries with backoff instead of surfacing an error.
 *
 * @returns The cards, or null while loading.
 */
export function useFeed(): FeedCard[] | null {
  const [cards, setCards] = useState<FeedCard[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const load = async (delayMs: number) => {
      try {
        const res = await fetch("/api/feed", { cache: "no-store" });
        if (!res.ok) throw new Error(`feed ${res.status}`);
        const body = (await res.json()) as FeedResponse;
        if (!cancelled) setCards(body.cards);
      } catch {
        if (!cancelled) {
          timer = setTimeout(() => void load(Math.min(delayMs * 2, MAX_RETRY_MS)), delayMs);
        }
      }
    };
    void load(1000);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, []);

  return cards;
}
