"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

import { normalizeHandle, validateHandle, type HandleRegistry } from "@/lib/handles";

const REFRESH_MS = 60_000;

function shortAddress(addr: string): string {
  return addr.length > 10 ? `${addr.slice(0, 4)}…${addr.slice(-4)}` : addr;
}

export interface HandlesContextValue {
  byWallet: Record<string, string>;
  byHandle: Record<string, string>;
  loaded: boolean;
  /** Returns `@handle` if this wallet has claimed one on-chain, else `null`. */
  handleOf: (wallet: string | null | undefined) => string | null;
  /** Display name: `"You (@handle)"` / `"You"` for `me`, else `"@handle"`, else shortened pubkey. */
  labelOf: (wallet: string | null | undefined, me?: string | null) => string;
  /** Two-character initials for avatars: handle initials if claimed, else wallet prefix. */
  avatarText: (wallet: string | null | undefined) => string;
  /** Checks syntax, reserved list, and global uniqueness against the live registry. */
  checkAvailability: (
    raw: string,
    myWallet?: string | null
  ) => { ok: boolean; handle?: string; reason?: string };
  /** Optimistically reflects a newly confirmed handle across the UI immediately. */
  setOptimistic: (wallet: string, rawHandle: string) => void;
  /** Forces a fresh read from `/api/handles?refresh=1`. */
  refresh: (force?: boolean) => Promise<void>;
}

const HandlesContext = createContext<HandlesContextValue | null>(null);

/**
 * Global on-chain username (`@handle`) provider. Fetches `/api/handles` once and refreshes every
 * minute so every social surface (Leaderboard, TraderSheet, Takes, Holders, Community Cards,
 * Call Receipts, Wallet) displays `@handle` automatically.
 */
export function HandlesProvider({ children }: { children: ReactNode }) {
  const [byWallet, setByWallet] = useState<Record<string, string>>({});
  const [byHandle, setByHandle] = useState<Record<string, string>>({});
  const [loaded, setLoaded] = useState(false);

  const refresh = useCallback(async (force = false) => {
    try {
      const res = await fetch(force ? "/api/handles?refresh=1" : "/api/handles", force ? { cache: "no-store" } : undefined);
      if (!res.ok) return;
      const data = (await res.json()) as HandleRegistry;
      if (data.byWallet && data.byHandle) {
        setByWallet(data.byWallet);
        setByHandle(data.byHandle);
        setLoaded(true);
      }
    } catch {
      // Keep last good registry on transient error.
    }
  }, []);

  useEffect(() => {
    void refresh(false);
    const t = setInterval(() => {
      if (document.visibilityState === "visible") void refresh(false);
    }, REFRESH_MS);
    return () => clearInterval(t);
  }, [refresh]);

  const setOptimistic = useCallback((wallet: string, rawHandle: string) => {
    const clean = normalizeHandle(rawHandle);
    setByWallet((prev) => {
      const next = { ...prev, [wallet]: clean };
      return next;
    });
    setByHandle((prev) => {
      const next = { ...prev };
      for (const [h, w] of Object.entries(next)) {
        if (w === wallet) delete next[h];
      }
      next[clean] = wallet;
      return next;
    });
  }, []);

  const value = useMemo<HandlesContextValue>(() => {
    const handleOf = (wallet: string | null | undefined): string | null => {
      if (!wallet) return null;
      const h = byWallet[wallet];
      return h ? `@${h}` : null;
    };

    const labelOf = (wallet: string | null | undefined, me?: string | null): string => {
      if (!wallet) return "—";
      const h = byWallet[wallet];
      if (me && wallet === me) return h ? `You (@${h})` : "You";
      return h ? `@${h}` : shortAddress(wallet);
    };

    const avatarText = (wallet: string | null | undefined): string => {
      if (!wallet) return "??";
      const h = byWallet[wallet];
      return (h ? h.slice(0, 2) : wallet.slice(0, 2)).toUpperCase();
    };

    const checkAvailability = (raw: string, myWallet?: string | null) => {
      const v = validateHandle(raw);
      if (!v.ok) return { ok: false, reason: v.error };
      const owner = byHandle[v.handle];
      if (owner && owner !== myWallet) {
        return { ok: false, handle: v.handle, reason: `@${v.handle} is already taken` };
      }
      return { ok: true, handle: v.handle };
    };

    return { byWallet, byHandle, loaded, handleOf, labelOf, avatarText, checkAvailability, setOptimistic, refresh };
  }, [byWallet, byHandle, loaded, setOptimistic, refresh]);

  return <HandlesContext.Provider value={value}>{children}</HandlesContext.Provider>;
}

/** Reads the live on-chain `@handle` registry (safe fallback if called outside provider). */
export function useHandles(): HandlesContextValue {
  const ctx = useContext(HandlesContext);
  if (ctx) return ctx;
  return {
    byWallet: {},
    byHandle: {},
    loaded: false,
    handleOf: () => null,
    labelOf: (w, me) => (w && me && w === me ? "You" : w ? shortAddress(w) : "—"),
    avatarText: (w) => (w ? w.slice(0, 2).toUpperCase() : "??"),
    checkAvailability: (raw) => {
      const v = validateHandle(raw);
      return v.ok ? { ok: true, handle: v.handle } : { ok: false, reason: v.error };
    },
    setOptimistic: () => undefined,
    refresh: async () => undefined,
  };
}
