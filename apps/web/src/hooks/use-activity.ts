"use client";

import { useCallback, useEffect, useState } from "react";

import { useFlickWallet } from "@/components/WalletProvider";
import { parseHandleMemo } from "@/lib/handles";
import { TAKE_MEMO_PREFIX } from "@/lib/social";

/** One recent transaction of the embedded wallet. */
export interface ActivityItem {
  signature: string;
  /** Unix seconds; null when the cluster has no block time for it yet. */
  time: number | null;
  label: string;
  failed: boolean;
}

const LIMIT = 10;

/** Anchor logs `Instruction: <Name>`; the first one we know names the transaction. */
const LABELS: Record<string, string> = {
  OpenPosition: "opened perp",
  ClosePosition: "closed perp",
  DecreasePosition: "partly closed perp",
  SetTriggers: "set tp/sl",
  CancelTriggers: "removed tp/sl",
  ExecuteTrigger: "tp/sl closed perp",
  Liquidate: "liquidated",
  Swap: "bought prediction",
  ClaimWinnings: "claimed winnings",
  CreatePythMarket: "created price market",
  CreateMarket: "created market",
  ResolveMarket: "resolved market",
  MintTo: "received devnet usdc",
};

function labelFromTx(memo: string | null | undefined, logs: readonly string[] | null | undefined): string {
  if (memo) {
    const handle = parseHandleMemo(memo);
    if (handle) return `claimed @${handle}`;
    if (memo.includes(TAKE_MEMO_PREFIX)) return "posted take";
  }
  for (const line of logs ?? []) {
    const name = /Instruction: (\w+)/.exec(line)?.[1];
    if (name && LABELS[name]) return LABELS[name];
  }
  return "transaction";
}

/**
 * The wallet's last 10 transactions, labelled from their program logs. Loads when `active`
 * turns true (the wallet view opens), so a closed sheet costs no RPC calls.
 */
export function useActivity(active: boolean) {
  const { connection, publicKey } = useFlickWallet();
  const [items, setItems] = useState<ActivityItem[] | null>(null);
  const [error, setError] = useState(false);

  const load = useCallback(async () => {
    if (!publicKey) return;
    setError(false);
    try {
      // The public RPC rate-limits bursts; one retry after a pause clears most 429s.
      const sigs = await connection
        .getSignaturesForAddress(publicKey, { limit: LIMIT })
        .catch(async () => {
          await new Promise((r) => setTimeout(r, 1500));
          return connection.getSignaturesForAddress(publicKey, { limit: LIMIT });
        });
      // Labels are a nicety. A rate-limited batch falls back to one request at a time, stopping at
      // the first failure; unlabelled rows still list the signature.
      const opts = { maxSupportedTransactionVersion: 0, commitment: "confirmed" } as const;
      const txs = await connection
        .getTransactions(sigs.map((s) => s.signature), opts)
        .catch(async () => {
          const one: Awaited<ReturnType<typeof connection.getTransaction>>[] = [];
          for (const s of sigs) {
            const tx = await connection.getTransaction(s.signature, opts).catch(() => undefined);
            if (tx === undefined) break;
            one.push(tx);
          }
          return one;
        });
      setItems(
        sigs.map((s, i) => ({
          signature: s.signature,
          time: s.blockTime ?? null,
          label: s.err ? "failed transaction" : labelFromTx(s.memo, txs[i]?.meta?.logMessages),
          failed: s.err !== null,
        }))
      );
    } catch {
      setError(true);
    }
  }, [connection, publicKey]);

  useEffect(() => {
    if (active) void load();
  }, [active, load]);

  return { items, error, reload: load };
}
