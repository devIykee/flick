"use client";

import { evaluatePythRawPrice, type PythPriceSnapshot, type PythRawPrice } from "@flick/sdk";
import { useEffect, useState } from "react";

import type { PricesResponse } from "@/lib/feed-types";

const TICK_MS = 1000;

/**
 * Live Pyth prices, gated by the SDK every second on the browser's clock.
 *
 * The gate re-runs even when a poll fails, so a dead connection turns into `isPaused: true`
 * after 30s instead of freezing a price that looks live. Polling pauses while the tab is hidden.
 *
 * @returns Snapshots keyed by feed id; empty until the first response.
 */
export function useLivePrices(): Record<string, PythPriceSnapshot> {
  const [snapshots, setSnapshots] = useState<Record<string, PythPriceSnapshot>>({});

  useEffect(() => {
    const raw = new Map<string, PythRawPrice>();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let controller: AbortController | undefined;
    let stopped = false;

    const tick = async () => {
      controller = new AbortController();
      try {
        const res = await fetch("/api/prices", { cache: "no-store", signal: controller.signal });
        if (res.ok) {
          const body = (await res.json()) as PricesResponse;
          for (const p of body.prices) raw.set(p.feedId, p);
        }
      } catch {
        // Keep the last raw prices; the gate below marks them stale once they age out.
      }
      if (stopped) return;
      if (raw.size > 0) {
        const now = Math.floor(Date.now() / 1000);
        const next: Record<string, PythPriceSnapshot> = {};
        for (const [id, p] of raw) next[id] = evaluatePythRawPrice(p, now);
        setSnapshots(next);
      }
      if (!document.hidden) timer = setTimeout(() => void tick(), TICK_MS);
    };

    const onVisibility = () => {
      clearTimeout(timer);
      if (!document.hidden) void tick();
    };

    void tick();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stopped = true;
      clearTimeout(timer);
      controller?.abort();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  return snapshots;
}
