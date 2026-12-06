"use client";

import { LEVERAGE_CHIPS, SIZE_CHIPS_USD } from "@flick/sdk";
import { useCallback, useEffect, useState } from "react";

import { DEFAULT_LEVERAGE, DEFAULT_SIZE_USD } from "@/lib/trade-defaults";

/** Size and leverage applied to every swipe until changed. */
export interface TradePrefs {
  sizeUsd: (typeof SIZE_CHIPS_USD)[number];
  leverage: (typeof LEVERAGE_CHIPS)[number];
}

const STORAGE_KEY = "flick_trade_prefs_v1";
const DEFAULTS: TradePrefs = { sizeUsd: DEFAULT_SIZE_USD, leverage: DEFAULT_LEVERAGE };

function isSize(v: unknown): v is TradePrefs["sizeUsd"] {
  return (SIZE_CHIPS_USD as readonly unknown[]).includes(v);
}

function isLeverage(v: unknown): v is TradePrefs["leverage"] {
  return (LEVERAGE_CHIPS as readonly unknown[]).includes(v);
}

/**
 * The persisted default size and leverage. Storage can throw (Safari private mode, quota) or hold
 * stale values, so reads validate against the SDK chips and fall back to defaults, and writes
 * failing only lose persistence, never the in-memory choice.
 */
export function useTradePrefs(): [TradePrefs, (next: TradePrefs) => void] {
  const [prefs, setPrefs] = useState<TradePrefs>(DEFAULTS);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<Record<keyof TradePrefs, unknown>>;
      setPrefs({
        sizeUsd: isSize(parsed.sizeUsd) ? parsed.sizeUsd : DEFAULTS.sizeUsd,
        leverage: isLeverage(parsed.leverage) ? parsed.leverage : DEFAULTS.leverage,
      });
    } catch {
      // Unreadable storage: keep the defaults.
    }
  }, []);

  const save = useCallback((next: TradePrefs) => {
    setPrefs(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Storage unavailable: the choice still holds for this session.
    }
  }, []);

  return [prefs, save];
}
