"use client";

// First: the SDK calls `Buffer.from` at module load, so the global must exist before any SDK import.
import "@/lib/buffer-polyfill";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import {
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  Transaction,
} from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { DEVNET_USDC_MINT, USDC_PRECISION } from "@flick/sdk";

import { loadOrCreateVaultSigner, type SecurityMode, type VaultSigner } from "@/lib/key-vault";
import { sendAndConfirm } from "@/lib/send-tx";

const DEFAULT_DEVNET_RPC = "https://api.devnet.solana.com";

/**
 * Context value for Flick's embedded devnet wallet backed by a non-extractable WebCrypto Ed25519
 * `CryptoKey` stored in IndexedDB (`lib/key-vault.ts`). Raw secret key bytes are never exposed
 * on React context or stored in `localStorage`.
 */
export interface FlickWalletContextValue {
  connection: Connection;
  publicKey: PublicKey | null;
  securityMode: SecurityMode;
  solBalance: number;
  usdcBalance: number;
  /** False until the first successful balance read, so a zero is never mistaken for "unfunded". */
  balancesLoaded: boolean;
  isFunding: boolean;
  ready: boolean;
  /** Signs and confirms a Solana devnet transaction silently with zero popups (allowlist-guarded). */
  signAndSend: (tx: Transaction) => Promise<string>;
  /** Signs raw message bytes using the non-extractable vault key (e.g. `@username` claim). */
  signMessage: (message: Uint8Array) => Promise<Uint8Array>;
  /**
   * Exports the base58 64-byte secret key only on explicit user action. For passkey-linked
   * wallets, `reauthPasskey` re-derives the key behind a fresh biometric prompt.
   */
  exportSecretKeyBase58: (reauthPasskey?: () => Promise<Keypair>) => Promise<string>;
  /** Requests devnet SOL (gas) + mock USDC from `/api/faucet` and refreshes balances. */
  fundWallet: () => Promise<void>;
  /** Refreshes on-chain SOL and mock USDC balances; resolves false if the read failed. */
  refreshBalances: () => Promise<boolean>;
}

const FlickWalletContext = createContext<FlickWalletContextValue | null>(null);

/**
 * Loads or generates an embedded Solana devnet wallet inside the browser's non-extractable
 * WebCrypto + IndexedDB key vault so users swipe immediately with zero popups and zero plaintext
 * keys in `localStorage`.
 */
export function WalletProvider({ children }: { children: React.ReactNode }) {
  const endpoint = process.env.NEXT_PUBLIC_SOLANA_RPC_URL || DEFAULT_DEVNET_RPC;
  const connection = useMemo(() => new Connection(endpoint, "confirmed"), [endpoint]);

  const [signer, setSigner] = useState<VaultSigner | null>(null);
  const [solBalance, setSolBalance] = useState(0);
  const [usdcBalance, setUsdcBalance] = useState(0);
  const [balancesLoaded, setBalancesLoaded] = useState(false);
  const [isFunding, setIsFunding] = useState(false);
  const [ready, setReady] = useState(false);

  const refreshBalances = useCallback(async (): Promise<boolean> => {
    if (!signer) return false;
    try {
      const lamports = await connection.getBalance(signer.publicKey);
      setSolBalance(lamports / LAMPORTS_PER_SOL);

      const ata = getAssociatedTokenAddressSync(DEVNET_USDC_MINT, signer.publicKey);
      const tokenAcc = await connection.getTokenAccountBalance(ata).catch(() => null);
      setUsdcBalance(
        tokenAcc ? Number(tokenAcc.value.amount) / USDC_PRECISION : 0
      );
      setBalancesLoaded(true);
      return true;
    } catch {
      // Non-fatal RPC read error.
      return false;
    }
  }, [connection, signer]);

  const fundingPromiseRef = useMemo<{ current: Promise<void> | null }>(() => ({ current: null }), []);

  const fundWallet = useCallback(async () => {
    if (!signer) throw new Error("wallet not ready");
    if (fundingPromiseRef.current) return fundingPromiseRef.current;
    setIsFunding(true);
    const req = (async () => {
      try {
        const res = await fetch("/api/faucet", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ wallet: signer.publicKey.toBase58() }),
        });
        if (!res.ok) {
          const err = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(err.error || "faucet failed");
        }
        await refreshBalances();
      } finally {
        fundingPromiseRef.current = null;
        setIsFunding(false);
      }
    })();
    fundingPromiseRef.current = req;
    return req;
  }, [signer, refreshBalances, fundingPromiseRef]);

  useEffect(() => {
    let cancelled = false;
    void loadOrCreateVaultSigner().then((vaultSigner) => {
      if (cancelled) return;
      setSigner(vaultSigner);
      setReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Onboarding waits on the first read, so keep retrying until one succeeds.
  useEffect(() => {
    if (!signer) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const attempt = async (delayMs: number) => {
      if (cancelled || (await refreshBalances())) return;
      timer = setTimeout(() => void attempt(Math.min(delayMs * 2, 15_000)), delayMs);
    };
    void attempt(1000);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [signer, refreshBalances]);

  const txQueueRef = useMemo(() => ({ tail: Promise.resolve() }), []);

  const signAndSend = useCallback(
    async (tx: Transaction): Promise<string> => {
      if (!signer) throw new Error("wallet not ready");
      let resolveSig!: (sig: string) => void;
      let rejectSig!: (err: unknown) => void;
      const resultPromise = new Promise<string>((res, rej) => {
        resolveSig = res;
        rejectSig = rej;
      });

      txQueueRef.tail = txQueueRef.tail.then(async () => {
        try {
          const sig = await sendAndConfirm(connection, tx, signer);
          void refreshBalances();
          resolveSig(sig);
        } catch (err) {
          rejectSig(err);
        }
      });

      return resultPromise;
    },
    [connection, signer, refreshBalances, txQueueRef]
  );

  const signMessage = useCallback(
    async (message: Uint8Array): Promise<Uint8Array> => {
      if (!signer) throw new Error("wallet not ready");
      return signer.signMessage(message);
    },
    [signer]
  );

  const exportSecretKeyBase58 = useCallback(
    async (reauthPasskey?: () => Promise<Keypair>): Promise<string> => {
      if (!signer) throw new Error("wallet not ready");
      return signer.exportSecretKeyBase58(reauthPasskey);
    },
    [signer]
  );

  const value = useMemo<FlickWalletContextValue>(
    () => ({
      connection,
      publicKey: signer?.publicKey ?? null,
      securityMode: signer?.securityMode ?? "webcrypto-vault",
      solBalance,
      usdcBalance,
      balancesLoaded,
      isFunding,
      ready,
      signAndSend,
      signMessage,
      exportSecretKeyBase58,
      fundWallet,
      refreshBalances,
    }),
    [
      connection,
      signer,
      solBalance,
      usdcBalance,
      balancesLoaded,
      isFunding,
      ready,
      signAndSend,
      signMessage,
      exportSecretKeyBase58,
      fundWallet,
      refreshBalances,
    ]
  );

  return (
    <FlickWalletContext.Provider value={value}>
      {children}
    </FlickWalletContext.Provider>
  );
}

/** Hook returning the non-extractable embedded devnet wallet and silent signer. */
export function useFlickWallet(): FlickWalletContextValue {
  const ctx = useContext(FlickWalletContext);
  if (!ctx) throw new Error("useFlickWallet must be used inside WalletProvider");
  return ctx;
}
