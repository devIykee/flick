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

const DEFAULT_DEVNET_RPC = "https://api.devnet.solana.com";
const STORAGE_KEY = "flick_devnet_wallet_v1";

/** Context value for Flick's zero-friction auto-generated embedded devnet wallet. */
export interface FlickWalletContextValue {
  connection: Connection;
  /** Auto-generated Ed25519 keypair persisted in localStorage (devnet demo only). */
  keypair: Keypair | null;
  publicKey: PublicKey | null;
  solBalance: number;
  usdcBalance: number;
  /** False until the first successful balance read, so a zero is never mistaken for "unfunded". */
  balancesLoaded: boolean;
  isFunding: boolean;
  ready: boolean;
  /** Signs and confirms a Solana devnet transaction silently with zero popups. */
  signAndSend: (tx: Transaction) => Promise<string>;
  /** Requests devnet SOL (gas) + mock USDC from `/api/faucet` and refreshes balances. */
  fundWallet: () => Promise<void>;
  /** Refreshes on-chain SOL and mock USDC balances; resolves false if the read failed. */
  refreshBalances: () => Promise<boolean>;
}

const FlickWalletContext = createContext<FlickWalletContextValue | null>(null);

function loadOrCreateKeypair(): Keypair {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const bytes = Uint8Array.from(JSON.parse(raw) as number[]);
      if (bytes.length === 64) {
        return Keypair.fromSecretKey(bytes);
      }
    }
  } catch {
    // Corrupted or blocked storage — generate fresh ephemeral keypair.
  }
  const fresh = Keypair.generate();
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(Array.from(fresh.secretKey)));
  } catch {
    // Safari Private Browsing / iframe fallback: keep keypair in memory for this session.
  }
  return fresh;
}

/**
 * Confirms a transaction via fast HTTP status polling (immune to iOS Safari PWA WebSocket drops).
 */
async function sendAndConfirmViaHttp(
  connection: Connection,
  tx: Transaction,
  signer: Keypair
): Promise<string> {
  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
  tx.recentBlockhash = blockhash;
  tx.feePayer = signer.publicKey;
  tx.sign(signer);

  const sig = await connection.sendRawTransaction(tx.serialize(), {
    skipPreflight: false,
    preflightCommitment: "confirmed",
    maxRetries: 3,
  });

  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    const { value } = await connection.getSignatureStatuses([sig]);
    const status = value[0];
    if (status) {
      if (status.err) {
        throw new Error(`transaction failed: ${JSON.stringify(status.err)}`);
      }
      if (status.confirmationStatus === "confirmed" || status.confirmationStatus === "finalized") {
        return sig;
      }
    }
    const blockHeight = await connection.getBlockHeight("confirmed").catch(() => 0);
    if (blockHeight > lastValidBlockHeight) {
      throw new Error("transaction expired before confirmation");
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error("transaction confirmation timed out");
}

/**
 * Automatically generates and persists an embedded Solana devnet wallet per browser
 * so users swipe immediately with zero wallet extensions or approval popups.
 */
export function WalletProvider({ children }: { children: React.ReactNode }) {
  const endpoint = process.env.NEXT_PUBLIC_SOLANA_RPC_URL || DEFAULT_DEVNET_RPC;
  const connection = useMemo(() => new Connection(endpoint, "confirmed"), [endpoint]);

  const [keypair, setKeypair] = useState<Keypair | null>(null);
  const [solBalance, setSolBalance] = useState(0);
  const [usdcBalance, setUsdcBalance] = useState(0);
  const [balancesLoaded, setBalancesLoaded] = useState(false);
  const [isFunding, setIsFunding] = useState(false);
  const [ready, setReady] = useState(false);

  const refreshBalances = useCallback(async (): Promise<boolean> => {
    if (!keypair) return false;
    try {
      const lamports = await connection.getBalance(keypair.publicKey);
      setSolBalance(lamports / LAMPORTS_PER_SOL);

      const ata = getAssociatedTokenAddressSync(DEVNET_USDC_MINT, keypair.publicKey);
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
  }, [connection, keypair]);

  const fundWallet = useCallback(async () => {
    if (!keypair || isFunding) return;
    setIsFunding(true);
    try {
      const res = await fetch("/api/faucet", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ wallet: keypair.publicKey.toBase58() }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error || "faucet failed");
      }
      await refreshBalances();
    } finally {
      setIsFunding(false);
    }
  }, [keypair, isFunding, refreshBalances]);

  useEffect(() => {
    const kp = loadOrCreateKeypair();
    setKeypair(kp);
    setReady(true);
  }, []);

  // Onboarding waits on the first read, so keep retrying until one succeeds.
  useEffect(() => {
    if (!keypair) return;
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
  }, [keypair, refreshBalances]);

  const txQueueRef = useMemo(() => ({ tail: Promise.resolve() }), []);

  const signAndSend = useCallback(
    async (tx: Transaction): Promise<string> => {
      if (!keypair) throw new Error("wallet not ready");
      let resolveSig!: (sig: string) => void;
      let rejectSig!: (err: unknown) => void;
      const resultPromise = new Promise<string>((res, rej) => {
        resolveSig = res;
        rejectSig = rej;
      });

      txQueueRef.tail = txQueueRef.tail.then(async () => {
        try {
          const sig = await sendAndConfirmViaHttp(connection, tx, keypair);
          void refreshBalances();
          resolveSig(sig);
        } catch (err) {
          rejectSig(err);
        }
      });

      return resultPromise;
    },
    [connection, keypair, refreshBalances, txQueueRef]
  );

  const value = useMemo<FlickWalletContextValue>(
    () => ({
      connection,
      keypair,
      publicKey: keypair?.publicKey ?? null,
      solBalance,
      usdcBalance,
      balancesLoaded,
      isFunding,
      ready,
      signAndSend,
      fundWallet,
      refreshBalances,
    }),
    [connection, keypair, solBalance, usdcBalance, balancesLoaded, isFunding, ready, signAndSend, fundWallet, refreshBalances]
  );

  return (
    <FlickWalletContext.Provider value={value}>
      {children}
    </FlickWalletContext.Provider>
  );
}

/** Hook returning the auto-generated embedded devnet wallet and silent signer. */
export function useFlickWallet(): FlickWalletContextValue {
  const ctx = useContext(FlickWalletContext);
  if (!ctx) throw new Error("useFlickWallet must be used inside WalletProvider");
  return ctx;
}
