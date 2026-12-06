"use client";

import { PYTH_PRICE_ACCOUNTS, USDC_PRECISION } from "@flick/sdk";
import { PublicKey } from "@solana/web3.js";
import { useCallback } from "react";

import type { SwipeDirection } from "@/components/swipe-card";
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
  const wallet = useFlickWallet();
  const toast = useToast();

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
              const minOutputMicro = await quoteMinOutputMicro(wallet.connection, marketPda, side, sizeUsd);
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
    [run, wallet]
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

  return { trade, close, claim };
}
