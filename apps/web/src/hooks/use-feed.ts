"use client";

import { useEffect, useState } from "react";

import type { FeedResponse } from "@/lib/feed-types";

const MAX_RETRY_MS = 30_000;
/** New markets (the keeper adds rolling ones) and fresh odds arrive without a reload. */
const REFRESH_MS = 60_000;

/**
 * Loads the card inventory, then refreshes it every minute while the page is visible. The spec
 * has no feed error screen, so a failed first load keeps the skeleton up and retries with
 * backoff; a failed refresh keeps the last good inventory.
 *
 * @returns The feed, or null while loading.
 */
export function useFeed(): FeedResponse | null {
  const [feed, setFeed] = useState<FeedResponse | null>(null);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const load = async (delayMs: number) => {
      try {
        const res = await fetch("/api/feed", { cache: "no-store" });
        if (!res.ok) throw new Error(`feed ${res.status}`);
        const body = (await res.json()) as FeedResponse;
        if (!cancelled) setFeed(body);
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
