"use client";

import { useEffect, useState } from "react";

import type { SpotResponse } from "@/app/api/spot/route";

const POLL_MS = 4_000;

/**
 * Latest Pyth prices for every listed asset (`/api/spot`), refreshed every 4s while the page is
 * visible. Prediction cards use them for "now $X vs strike"; perps keep using on-chain prices.
 */
export function useSpotPrices(): SpotResponse {
  const [prices, setPrices] = useState<SpotResponse>({});
  useEffect(() => {
    let stopped = false;
    const load = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const res = await fetch("/api/spot", { cache: "no-store" });
        if (res.ok && !stopped) setPrices((await res.json()) as SpotResponse);
      } catch {
        // Keep the last prices; the next poll retries.
      }
    };
    void load();
    const t = setInterval(() => void load(), POLL_MS);
    return () => {
      stopped = true;
      clearInterval(t);
    };
  }, []);
  return prices;
}
