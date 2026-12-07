"use client";

import type { PythPriceSnapshot } from "@flick/sdk";
import { useEffect, useRef } from "react";

import type { MarketSymbol } from "@/lib/feed-types";

/** Ask for a refresh this long after publish: well before the program's 30 s limit. */
const REFRESH_AT_AGE_SECS = 18;
/** Never ask more often than this from one browser. */
const MIN_INTERVAL_MS = 12_000;

/**
 * Keeps the on-chain Pyth prices fresh while the app is open. Devnet updates them only every
 * 50–300 s, so without this perp cards spend most of their time "price paused"; when any price is
 * ageing, the server keeper pushes a fresh verified update (`/api/push-prices`), which the
 * program accepts like any other. The server ignores requests while prices are fresh.
 */
export function useOracleRefresh(prices: Partial<Record<MarketSymbol, PythPriceSnapshot>>): void {
  const lastAsk = useRef(0);
  useEffect(() => {
    if (document.hidden || Date.now() - lastAsk.current < MIN_INTERVAL_MS) return;
    const now = Math.floor(Date.now() / 1000);
    const ageing = Object.values(prices).some((p) => p && p.publishTime > 0 && now - p.publishTime >= REFRESH_AT_AGE_SECS);
    if (!ageing) return;
    lastAsk.current = Date.now();
    void fetch("/api/push-prices", { method: "POST", cache: "no-store" }).catch(() => {
      // The next tick asks again; a failed refresh only means the price may pause.
    });
  }, [prices]);
}
