"use client";

import { PublicKey } from "@solana/web3.js";
import { useCallback, useEffect, useState } from "react";

import { safeStorage } from "@/lib/storage";

const STORAGE_KEY = "flick_following_v1";
const MAX_FOLLOWING = 100;
const CHANGE_EVENT = "flick-following-changed";

function loadFollowing(): string[] {
  try {
    const parsed = JSON.parse(safeStorage.get(STORAGE_KEY) ?? "[]") as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((v): v is string => typeof v === "string" && v.length >= 32 && v.length <= 44).slice(0, MAX_FOLLOWING);
  } catch {
    return [];
  }
}

function saveFollowing(list: readonly string[]): void {
  safeStorage.set(STORAGE_KEY, JSON.stringify(list.slice(0, MAX_FOLLOWING)));
  if (typeof window !== "undefined") window.dispatchEvent(new Event(CHANGE_EVENT));
}

/**
 * Private wallet follow list persisted locally per device.
 *
 * Intentionally private (never publishes public follower counts), countering reputational
 * disposition-effect distortion (Pelster & Hofmann 2018; Management Science 2025).
 */
export function useFollowing() {
  const [list, setList] = useState<string[]>([]);

  useEffect(() => {
    const sync = () => setList(loadFollowing());
    sync();
    window.addEventListener(CHANGE_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(CHANGE_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  const followingSet = new Set(list);

  const isFollowing = useCallback((wallet: string) => followingSet.has(wallet), [list]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggleFollow = useCallback((wallet: string): boolean => {
    let canonical: string;
    try {
      canonical = new PublicKey(wallet).toBase58();
    } catch {
      return false;
    }
    const current = loadFollowing();
    const exists = current.includes(canonical);
    const next = exists ? current.filter((w) => w !== canonical) : [canonical, ...current].slice(0, MAX_FOLLOWING);
    saveFollowing(next);
    setList(next);
    return !exists;
  }, []);

  return { following: list, isFollowing, toggleFollow };
}
