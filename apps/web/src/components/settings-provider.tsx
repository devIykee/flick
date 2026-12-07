"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";

import { safeStorage } from "@/lib/storage";

/** Priority fee tiers, micro-lamports per compute unit added to every trade. */
export const SPEEDS = {
  normal: 0,
  fast: 10_000,
  turbo: 100_000,
} as const;
export type Speed = keyof typeof SPEEDS;

/** Accepted shortfall on a prediction buy, bps. */
export const SLIPPAGE_CHOICES_BPS = [50, 100, 200, 500] as const;
export type SlippageBps = (typeof SLIPPAGE_CHOICES_BPS)[number];

/** User settings that change how trades are sent and how the app feels. */
export interface Settings {
  speed: Speed;
  slippageBps: SlippageBps;
  haptics: boolean;
}

const DEFAULTS: Settings = { speed: "normal", slippageBps: 100, haptics: true };
const STORAGE_KEY = "flick_settings_v1";

function parse(raw: string | null): Settings {
  if (!raw) return DEFAULTS;
  try {
    const v = JSON.parse(raw) as Partial<Record<keyof Settings, unknown>>;
    return {
      speed: typeof v.speed === "string" && v.speed in SPEEDS ? (v.speed as Speed) : DEFAULTS.speed,
      slippageBps: (SLIPPAGE_CHOICES_BPS as readonly unknown[]).includes(v.slippageBps)
        ? (v.slippageBps as SlippageBps)
        : DEFAULTS.slippageBps,
      haptics: typeof v.haptics === "boolean" ? v.haptics : DEFAULTS.haptics,
    };
  } catch {
    return DEFAULTS;
  }
}

const SettingsContext = createContext<{ settings: Settings; update: (patch: Partial<Settings>) => void } | null>(null);

/** Holds the persisted settings for the whole app; storage failures keep them in memory only. */
export function SettingsProvider({ children }: { children: React.ReactNode }) {
  const [settings, setSettings] = useState<Settings>(DEFAULTS);
  useEffect(() => setSettings(parse(safeStorage.get(STORAGE_KEY))), []);
  const update = useCallback((patch: Partial<Settings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      safeStorage.set(STORAGE_KEY, JSON.stringify(next));
      return next;
    });
  }, []);
  const value = useMemo(() => ({ settings, update }), [settings, update]);
  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
}

/** Current settings and a setter that persists them. */
export function useSettings() {
  const ctx = useContext(SettingsContext);
  if (!ctx) throw new Error("useSettings must be used inside SettingsProvider");
  return ctx;
}
