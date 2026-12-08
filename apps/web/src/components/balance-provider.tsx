"use client";

import { DEVNET_USDC_MINT, USDC_PRECISION } from "@flick/sdk";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { LAMPORTS_PER_SOL } from "@solana/web3.js";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";

import { useFlickWallet } from "./WalletProvider";

interface Balances {
  usdc: number;
  sol: number;
  /** False until the first successful read; a zero is never mistaken for "unfunded". */
  loaded: boolean;
  /** Re-reads now (after a trade lands). */
  refresh: () => Promise<void>;
}

const BalanceContext = createContext<Balances | null>(null);
const POLL_MS = 15_000;

/**
 * The wallet's SOL and USDC balances, read in one request (`getMultipleAccountsInfo`). A failed
 * or rate-limited read keeps the last known balances: only a token account that really does not
 * exist counts as $0. The wallet provider's own balances fell to $0 on any read error, which on
 * public devnet RPC happened right after most trades.
 */
export function BalanceProvider({ children }: { children: React.ReactNode }) {
  const { connection, publicKey } = useFlickWallet();
  const [state, setState] = useState({ usdc: 0, sol: 0, loaded: false });
  const owner = useRef(publicKey?.toBase58());

  const refresh = useCallback(async () => {
    if (!publicKey) return;
    try {
      const ata = getAssociatedTokenAddressSync(DEVNET_USDC_MINT, publicKey);
      const [solInfo, tokenInfo] = await connection.getMultipleAccountsInfo([publicKey, ata], "confirmed");
      setState({
        sol: (solInfo?.lamports ?? 0) / LAMPORTS_PER_SOL,
        usdc: tokenInfo && tokenInfo.data.length >= 72 ? Number(tokenInfo.data.readBigUInt64LE(64)) / USDC_PRECISION : 0,
        loaded: true,
      });
    } catch {
      // Keep the last good balances; the next poll retries.
    }
  }, [connection, publicKey]);

  useEffect(() => {
    // A different wallet (passkey sign-in) starts from "unknown", not the old balances.
    if (owner.current !== publicKey?.toBase58()) {
      owner.current = publicKey?.toBase58();
      setState({ usdc: 0, sol: 0, loaded: false });
    }
    void refresh();
    const t = setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, POLL_MS);
    const onVis = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [publicKey, refresh]);

  const value = useMemo(() => ({ ...state, refresh }), [state, refresh]);
  return <BalanceContext.Provider value={value}>{children}</BalanceContext.Provider>;
}

/** The wallet's balances, kept through RPC errors. */
export function useBalances(): Balances {
  const ctx = useContext(BalanceContext);
  if (!ctx) throw new Error("useBalances must be used inside BalanceProvider");
  return ctx;
}
