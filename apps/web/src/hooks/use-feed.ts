"use client";

import { useEffect, useState } from "react";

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
 * the fresh inventory replaces it quietly; live prices come from chain either way. A failed
 * first load keeps the skeleton (or the saved feed) up and retries with backoff; a failed
 * refresh keeps the last good inventory.
 *
 * @returns The feed, or null while loading.
 */
export function useFeed(): FeedResponse | null {
  const [feed, setFeed] = useState<FeedResponse | null>(null);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    try {
      const saved = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "null") as FeedResponse | null;
      if (saved && Array.isArray(saved.cards) && Date.now() - saved.updatedAt < MAX_SAVED_AGE_MS) setFeed(saved);
    } catch {
      // Storage blocked or corrupt: start from the network.
    }

    const load = async (delayMs: number) => {
      try {
        const res = await fetch("/api/feed");
        if (!res.ok) throw new Error(`feed ${res.status}`);
        const text = await res.text();
        const body = JSON.parse(text) as FeedResponse;
        if (!cancelled) setFeed(body);
        try {
          if (text.length < MAX_SAVED_BYTES) window.localStorage.setItem(STORAGE_KEY, text);
        } catch {
          // Quota or private mode: the feed still works, it just is not saved.
        }
      } catch {
        if (!cancelled) {
          timer = setTimeout(() => void load(Math.min(delayMs * 2, MAX_RETRY_MS)), delayMs);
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
  }, []);

  return feed;
}
