"use client";

import { useCallback, useLayoutEffect, useState } from "react";

import { safeStorage } from "@/lib/storage";

/**
 * A boolean flag that survives reloads ("seen onboarding", "finished tutorial").
 *
 * @returns `null` until read on the client (the server cannot know), then the flag, a setter, and
 * a reset (Settings → replay tutorial).
 */
export function usePersistentFlag(key: string): [boolean | null, () => void, () => void] {
  const [value, setValue] = useState<boolean | null>(null);
  // Read before first paint so the right screen is the first one drawn.
  useLayoutEffect(() => {
    setValue(safeStorage.get(key) === "1");
  }, [key]);
  const raise = useCallback(() => {
    setValue(true);
    safeStorage.set(key, "1");
  }, [key]);
  const lower = useCallback(() => {
    setValue(false);
    safeStorage.set(key, "0");
  }, [key]);
  return [value, raise, lower];
}
