"use client";

import "@/lib/buffer-polyfill";

import { fetchPythPricesOnChain, MAX_ORACLE_AGE_SECS, type PythPriceSnapshot } from "@flick/sdk";
import { useEffect, useState } from "react";

import type { MarketSymbol } from "@/lib/feed-types";
import { getConnection } from "@/lib/solana";

const TICK_MS = 1000;

type Prices = Partial<Record<MarketSymbol, PythPriceSnapshot>>;

/**
 * Live Pyth prices read from the sponsored on-chain `PriceUpdateV2` accounts, which are what
 * `flick_perps` itself checks, so "price paused" here means the program would reject the trade.
 *
 * When a read fails the last snapshots are kept but still age out: past `MAX_ORACLE_AGE_SECS`
 * they flip to paused, so a dead RPC never leaves a price that looks live. Polling stops while
 * the tab is hidden.
 *
 * @returns Snapshots keyed by symbol; empty until the first read.
 */
export function useLivePrices(): Prices {
  const [prices, setPrices] = useState<Prices>({});

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;

    const tick = async () => {
      try {
        const next = await fetchPythPricesOnChain(getConnection());
        if (!stopped) setPrices(next);
      } catch {
        const now = Math.floor(Date.now() / 1000);
        if (!stopped) {
          setPrices((prev) => {
            const aged: Prices = {};
            for (const [k, snap] of Object.entries(prev) as [MarketSymbol, PythPriceSnapshot][]) {
              aged[k] =
                !snap.isPaused && now - snap.publishTime > MAX_ORACLE_AGE_SECS
                  ? { ...snap, isPaused: true, pauseReason: "stale" }
                  : snap;
            }
            return aged;
          });
        }
      }
      if (!stopped && !document.hidden) timer = setTimeout(() => void tick(), TICK_MS);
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
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  return prices;
}
