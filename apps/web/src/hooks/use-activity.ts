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
      // Skip RPC tx reads for failed txs or memo-labelled actions (handles, takes).
      // Use individual getTransaction calls (never batch arrays, which free-tier RPCs silently null).
      const opts = { maxSupportedTransactionVersion: 0, commitment: "confirmed" } as const;
      const labels: string[] = [];
      for (const s of sigs) {
        if (s.err) {
          labels.push("failed transaction");
          continue;
        }
        const memoLabel = labelFromTx(s.memo, null);
        if (memoLabel !== "transaction") {
          labels.push(memoLabel);
          continue;
        }
        const tx = await connection.getTransaction(s.signature, opts).catch(() => null);
        labels.push(labelFromTx(s.memo, tx?.meta?.logMessages));
      }
      setItems(
        sigs.map((s, i) => ({
          signature: s.signature,
          time: s.blockTime ?? null,
          label: labels[i] ?? "transaction",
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
