"use client";

import {
  buildCancelTriggersIx,
  buildDecreasePositionIx,
  buildExecuteTriggerIx,
  buildSetTriggersIx,
  PYTH_PRICE_ACCOUNTS,
  USDC_PRECISION,
} from "@flick/sdk";
import { ComputeBudgetProgram, PublicKey, Transaction, type TransactionInstruction } from "@solana/web3.js";
import { useCallback, useMemo } from "react";

import type { SwipeDirection } from "@/components/swipe-card";
import { SPEEDS, useSettings } from "@/components/settings-provider";
import { useToast } from "@/components/toast";
import { useFlickWallet } from "@/components/WalletProvider";
import type { FeedCard } from "@/lib/feed-types";
import {
  claimPredictionWinnings,
  closePerpPosition,
  devnetExplorerTxUrl,
  executePerpSwipe,
  executePredictionSwipe,
  type OpenPositionItem,
} from "@/lib/flick";
import { quoteMinOutputMicro } from "@/lib/prediction-quote";
import { tradeCopy } from "@/lib/trade-copy";

const CONFIRMED_MS = 3000;

/** Perp rows carry their market symbol as the title. */
function isPerpSymbol(s: string): s is keyof typeof PYTH_PRICE_ACCOUNTS {
  return s in PYTH_PRICE_ACCOUNTS;
}

/** Token-program "insufficient funds" (custom 0x1) or the runtime's lamports check. */
function isFundsError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /insufficient (funds|lamports)|custom program error: 0x1\b/i.test(msg);
}

/**
 * Adds the user's priority fee (Settings → transaction speed) unless the transaction already
 * sets a compute-unit price. Validators order by fee per compute unit, so a higher price lands
 * sooner when blocks are busy.
 */
function withPriorityFee(tx: Transaction, microLamports: number): Transaction {
  if (microLamports <= 0) return tx;
  const setsPrice = tx.instructions.some(
    (ix) => ix.programId.equals(ComputeBudgetProgram.programId) && ix.data[0] === 3
  );
  if (!setsPrice) tx.instructions.unshift(ComputeBudgetProgram.setComputeUnitPrice({ microLamports }));
  return tx;
}

interface Job {
  pending: string;
  done: string;
  failed: string;
  exec: () => Promise<string>;
}

/**
 * Sends trades from the embedded wallet and narrates them in toasts (docs/ui.md trade states).
 * Never blocks the feed: the caller fires and forgets. Every outcome is shown: confirmed with a
 * devnet explorer link, failed with tap to retry, or the out-of-funds toast.
 *
 * @param onLanded - Called after any confirmed transaction (refresh positions, balances).
 * @param onNeedFunds - Shows the out-of-funds toast.
 */
export function useTrader(onLanded: () => void, onNeedFunds: () => void) {
  const baseWallet = useFlickWallet();
  const toast = useToast();
  const { speed, slippageBps } = useSettings().settings;
  // Every trade below signs through this wallet, so the speed setting applies to all of them.
  const wallet = useMemo(
    () => ({ ...baseWallet, signAndSend: (tx: Transaction) => baseWallet.signAndSend(withPriorityFee(tx, SPEEDS[speed])) }),
    [baseWallet, speed]
  );

  const run = useCallback(
    async function runJob(job: Job): Promise<void> {
      toast.show({ tone: "neutral", text: job.pending, spinner: true });
      try {
        const sig = await job.exec();
        toast.show({
          tone: "long",
          text: job.done,
          link: { label: "view tx", href: devnetExplorerTxUrl(sig) },
          autoDismissMs: CONFIRMED_MS,
        });
        onLanded();
      } catch (err) {
        if (isFundsError(err)) return onNeedFunds();
        toast.show({ tone: "short", text: job.failed, onPress: () => void runJob(job) });
      }
    },
    [toast, onLanded, onNeedFunds]
  );

  /** A committed left/right swipe. */
  const trade = useCallback(
    (card: FeedCard, direction: Exclude<SwipeDirection, "up">, sizeUsd: number, leverage: number) => {
      const copy = tradeCopy(card, direction, sizeUsd, leverage);
      const exec =
        card.kind === "perp"
          ? () =>
              executePerpSwipe({
                wallet,
                marketId: card.marketId,
                isLong: direction === "right",
                collateralUsd: sizeUsd,
                leverage,
                pythPriceAccount: PYTH_PRICE_ACCOUNTS[card.symbol],
              })
          : async () => {
              const marketPda = new PublicKey(card.marketPda);
              const side = direction === "right" ? "yes" : "no";
              const minOutputMicro = await quoteMinOutputMicro(wallet.connection, marketPda, side, sizeUsd, slippageBps);
              return executePredictionSwipe({
                connection: wallet.connection,
                wallet,
                marketPda,
                side,
                stakeUsd: sizeUsd,
                minOutputMicro,
              });
            };
      void run({ ...copy, failed: "trade failed. tap to retry.", exec });
    },
    [run, wallet, slippageBps]
  );

  /** Positions sheet "close" on a perp. */
  const close = useCallback(
    (p: OpenPositionItem) => {
      const symbol = p.title;
      if (p.marketId === undefined || !isPerpSymbol(symbol)) return;
      const marketId = p.marketId;
      void run({
        pending: `closing ${p.title}`,
        done: `closed ${p.title}`,
        failed: "close failed. tap to retry.",
        exec: () => closePerpPosition({ wallet, marketId, pythPriceAccount: PYTH_PRICE_ACCOUNTS[symbol] }),
      });
    },
    [run, wallet]
  );

  /** Positions sheet "claim" on a won prediction. */
  const claim = useCallback(
    (p: OpenPositionItem) => {
      if (!p.pmAmmMarketPda) return;
      const marketPda = new PublicKey(p.pmAmmMarketPda);
      const amount = `$${p.sizeUsd.toFixed(2)}`;
      void run({
        pending: `claiming ${amount}`,
        done: `claimed ${amount}`,
        failed: "claim failed. tap to retry.",
        exec: () =>
          claimPredictionWinnings({
            connection: wallet.connection,
            wallet,
            marketPda,
            amountMicro: Math.round(p.sizeUsd * USDC_PRECISION),
          }),
      });
    },
    [run, wallet]
  );

  const send = useCallback(
    (ix: TransactionInstruction) => {
      if (!wallet.publicKey) throw new Error("wallet not ready");
      return wallet.signAndSend(new Transaction().add(ix));
    },
    [wallet]
  );

  /** Positions sheet partial close ("close 25%" / "close 50%"). */
  const decrease = useCallback(
    (p: OpenPositionItem, pct: number) => {
      const symbol = p.title;
      if (p.marketId === undefined || !isPerpSymbol(symbol) || !wallet.publicKey) return;
      const ix = buildDecreasePositionIx({
        trader: wallet.publicKey,
        marketId: p.marketId,
        closeBps: pct * 100,
        pythPriceAccount: PYTH_PRICE_ACCOUNTS[symbol],
      });
      void run({
        pending: `closing ${pct}% of ${symbol}`,
        done: `closed ${pct}% of ${symbol}`,
        failed: "close failed. tap to retry.",
        exec: () => send(ix),
      });
    },
    [run, send, wallet.publicKey]
  );

  /** Sets or clears TP/SL on a perp (0 = that side off; both 0 removes the order). */
  const setTriggers = useCallback(
    (p: OpenPositionItem, takeProfitUsd: number, stopLossUsd: number) => {
      if (p.marketId === undefined || !wallet.publicKey) return;
      const owner = wallet.publicKey;
      const marketId = p.marketId;
      const clearing = takeProfitUsd === 0 && stopLossUsd === 0;
      const ix = clearing
        ? buildCancelTriggersIx({ owner, marketId })
        : buildSetTriggersIx({ owner, marketId, takeProfitUsd, stopLossUsd });
      void run({
        pending: clearing ? "removing tp/sl" : "setting tp/sl",
        done: clearing ? "tp/sl removed" : "tp/sl set",
        failed: "tp/sl failed. tap to retry.",
        exec: () => send(ix),
      });
    },
    [run, send, wallet.publicKey]
  );

  /**
   * Executes the wallet's own triggered TP/SL while the app is open. The program is
   * permissionless here and pays the 0.10 USDC keeper reward to the caller, so the owner keeps it.
   */
  const executeTrigger = useCallback(
    (marketId: number, symbol: keyof typeof PYTH_PRICE_ACCOUNTS, kind: "take profit" | "stop loss") => {
      if (!wallet.publicKey) return;
      const ix = buildExecuteTriggerIx({
        keeper: wallet.publicKey,
        owner: wallet.publicKey,
        marketId,
        pythPriceAccount: PYTH_PRICE_ACCOUNTS[symbol],
      });
      void run({
        pending: `${kind} hit · closing ${symbol}`,
        done: `closed ${symbol}`,
        failed: "close failed. tap to retry.",
        exec: () => send(ix),
      });
    },
    [run, send, wallet.publicKey]
  );

  return { trade, close, claim, decrease, setTriggers, executeTrigger };
}
