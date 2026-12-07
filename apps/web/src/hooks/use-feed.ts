"use client";

import { useCallback, useEffect, useState } from "react";

import type { FeedResponse } from "@/lib/feed-types";

const MAX_RETRY_MS = 30_000;
/** New markets and fresh odds arrive in the background; the server shares one build, so this is cheap. */
const REFRESH_MS = 30_000;
/** The last feed, so a returning visitor sees cards at once while the fresh one loads. */
const STORAGE_KEY = "flick_feed_cache_v1";
/** A saved feed older than this is not shown: markets may have closed since. */
const MAX_SAVED_AGE_MS = 6 * 60 * 60_000;
/** Saved only below this size, to stay well inside localStorage quotas. */
const MAX_SAVED_BYTES = 400_000;

/**
 * Loads the card inventory, then refreshes it every 30 s while the page is visible. A returning
 * visitor starts from the last saved feed (if under six hours old), so cards appear at once and
 * the fresh inventory replaces it quietly; live prices come from chain either way. Supports an
 * optional `includeMarketPda` so direct Call Receipt links to pending community markets (or a
 * brand-new market the user just created) render immediately without waiting for `/admin` review.
 */
export function useFeed(includeMarketPda?: string | null): {
  feed: FeedResponse | null;
  refresh: (overrideInclude?: string | null) => Promise<void>;
} {
  const [feed, setFeed] = useState<FeedResponse | null>(null);

  const fetchFeed = useCallback(
    async (overrideInclude?: string | null) => {
      const target = overrideInclude !== undefined ? overrideInclude : includeMarketPda;
      const url = target ? `/api/feed?include=${encodeURIComponent(target)}` : "/api/feed";
      const res = await fetch(url, target ? { cache: "no-store" } : undefined);
      if (!res.ok) throw new Error(`feed ${res.status}`);
      const body = (await res.json()) as FeedResponse;
      setFeed(body);
    },
    [includeMarketPda]
  );

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    try {
      const saved = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "null") as FeedResponse | null;
      const hasPredictions = Boolean(saved?.cards?.some((c) => c.kind === "prediction"));
      if (saved && Array.isArray(saved.cards) && hasPredictions && Date.now() - saved.updatedAt < MAX_SAVED_AGE_MS) {
        setFeed(saved);
      }
    } catch {
      // Storage blocked or corrupt: start from the network.
    }

    const load = async (delayMs: number, bypassCache = false) => {
      try {
        const url = includeMarketPda ? `/api/feed?include=${encodeURIComponent(includeMarketPda)}` : "/api/feed";
        const res = await fetch(url, includeMarketPda || bypassCache ? { cache: "no-store" } : undefined);
        if (!res.ok) throw new Error(`feed ${res.status}`);
        const text = await res.text();
        const body = JSON.parse(text) as FeedResponse;
        const hasPredictions = body.cards.some((c) => c.kind === "prediction");
        if (!cancelled) {
          setFeed((prev) => {
            // Never replace a healthy feed (with predictions) with a transient perps-only degradation.
            if (!hasPredictions && prev?.cards.some((c) => c.kind === "prediction")) return prev;
            return body;
          });
        }
        if (hasPredictions) {
          try {
            if (text.length < MAX_SAVED_BYTES) window.localStorage.setItem(STORAGE_KEY, text);
          } catch {
            // Quota or private mode: the feed still works, it just is not saved.
          }
        } else if (!cancelled) {
          // Degraded perps-only response: fast-retry in 3s (bypassing browser cache) instead of waiting 30s.
          timer = setTimeout(() => void load(Math.min(delayMs * 2, MAX_RETRY_MS), true), 3000);
        }
      } catch {
        if (!cancelled) {
          timer = setTimeout(() => void load(Math.min(delayMs * 2, MAX_RETRY_MS), bypassCache), delayMs);
        }
      }
    };
    void load(1000);
    const refresh = setInterval(() => {
      if (document.visibilityState === "visible") void load(MAX_RETRY_MS);
    }, REFRESH_MS);

    return () => {
      cancelled = true;
      clearTimeout(timer);
      clearInterval(refresh);
    };
  }, [includeMarketPda]);

  const refresh = useCallback(
    async (overrideInclude?: string | null) => {
      try {
        await fetchFeed(overrideInclude);
      } catch {
        // Keep last good feed on transient refresh failure.
      }
    },
    [fetchFeed]
  );

  return { feed, refresh };
}
