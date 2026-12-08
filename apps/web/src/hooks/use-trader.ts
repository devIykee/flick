"use client";

import {
  fetchPythPricesOnChain,
  buildCancelTriggersIx,
  buildDecreasePositionIx,
  buildExecuteTriggerIx,
  buildSetTriggersIx,
  createReadOnlyPmAmmClient,
  DEVNET_USDC_MINT,
  getMarketPda,
  PM_AMM_PROGRAM_ID,
  PYTH_PRICE_ACCOUNTS,
  USDC_PRECISION,
} from "@flick/sdk";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  createBurnInstruction,
  createCloseAccountInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { ComputeBudgetProgram, PublicKey, Transaction, type TransactionInstruction } from "@solana/web3.js";
import { useCallback, useMemo } from "react";

import type { SwipeDirection } from "@/components/swipe-card";
import { useBalances } from "@/components/balance-provider";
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
import { isLostPosition } from "@/lib/prediction-positions";
import { quoteMinOutputMicro, quoteSellMinOutputMicro } from "@/lib/prediction-quote";
import { sendAndConfirm } from "@/lib/send-tx";
import { buildTakeIx, crowdContrastLabel, sanitizeTakeText } from "@/lib/social";
import { tradeCopy } from "@/lib/trade-copy";

const CONFIRMED_MS = 3000;
/** pm-AMM's swap solves the curve with fixed-point Newton steps; buys use the same budget. */
const SELL_COMPUTE_UNITS = 1_000_000;
/** Burn + CloseAccount = 2 small SPL instructions per lost position; 6 per tx fits safely under 1,232 bytes. */
const CLEAR_LOST_BATCH_SIZE = 6;
/** Approximate SPL Token ATA rent refunded per closed account (lamports → SOL). */
const ATA_RENT_SOL = 0.00203928;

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

/** One transaction at a time from this wallet, in order (blockhashes and balances stay sane). */
let queue: Promise<unknown> = Promise.resolve();
function enqueue<T>(run: () => Promise<T>): Promise<T> {
  const next = queue.then(run, run);
  queue = next.catch(() => undefined);
  return next;
}

/** Freshest acceptable on-chain price age before a perp transaction, seconds (program max: 30). */
const FRESH_SECS = 20;

/**
 * Makes sure the on-chain Pyth price a perp transaction will read is fresh. If it is older than
 * 20 s, asks `/api/push-prices` to post a new verified update and waits for it (up to 8 s).
 * Throws "price is updating" when it stays stale, instead of sending a transaction the program
 * would reject with `PriceStale` (the usual cause of failed closes on devnet).
 */
async function ensureFreshPrice(connection: Parameters<typeof fetchPythPricesOnChain>[0], symbol: keyof typeof PYTH_PRICE_ACCOUNTS) {
  const age = async () => {
    const snap = (await fetchPythPricesOnChain(connection).catch(() => null))?.[symbol];
    return snap ? Date.now() / 1000 - snap.publishTime : Infinity;
  };
  if ((await age()) <= FRESH_SECS) return;
  void fetch("/api/push-prices", { method: "POST" }).catch(() => undefined);
  const deadline = Date.now() + 8_000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 1_000));
    if ((await age()) <= FRESH_SECS) return;
  }
  throw new Error("price is updating");
}

/** A short, honest reason for a failed trade, from the program's error code or the RPC error. */
function failureReason(err: unknown): string | null {
  const msg = err instanceof Error ? err.message : String(err);
  if (/price is updating|0x1777|OraclePriceStale/i.test(msg)) return "price is updating. try again in a few seconds.";
  if (/0x1778|OracleConfidenceTooWide/i.test(msg)) return "price is too uncertain right now. try again shortly.";
  if (/0x177d|InsufficientPoolLiquidity/i.test(msg)) return "the pool can't cover that payout right now.";
  if (/0x1773|OpenInterestCapExceeded/i.test(msg)) return "this market is at its size limit. try a smaller size.";
  if (/0x177c|MarketPaused/i.test(msg)) return "this market is paused.";
  if (/0x177f|PositionWouldBeUnhealthy/i.test(msg)) return "that would leave the rest below maintenance margin.";
  if (/SlippageExceeded|slippage/i.test(msg)) return "price moved past your slippage. tap to retry.";
  if (/not confirmed yet/i.test(msg)) return "sent, not confirmed yet. check activity in your wallet.";
  // Fees and the rent for a first trade's token accounts come out of SOL, not USDC.
  if (/insufficient lamports|insufficient funds for rent|Attempt to debit an account but found no record|0x1\b/i.test(msg)) {
    return "not enough SOL for fees. tap get funds in your wallet.";
  }
  return null;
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
  const balances = useBalances();
  const toast = useToast();
  const { speed, slippageBps } = useSettings().settings;
  // Every trade below signs through this wallet: the user's priority fee, one transaction at a
  // time, and a sender that rides out public-RPC rate limits (lib/send-tx.ts). Balances are
  // re-read after each confirmed transaction.
  const wallet = useMemo(
    () => ({
      ...baseWallet,
      signAndSend: (tx: Transaction) =>
        enqueue(async () => {
          if (!baseWallet.publicKey) throw new Error("wallet not ready");
          const sig = await sendAndConfirm(baseWallet.connection, withPriorityFee(tx, SPEEDS[speed]), {
            publicKey: baseWallet.publicKey,
            signMessage: baseWallet.signMessage,
          });
          void balances.refresh();
          return sig;
        }),
    }),
    [baseWallet, speed, balances]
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
        toast.show({ tone: "short", text: failureReason(err) ?? job.failed, onPress: () => void runJob(job) });
      }
    },
    [toast, onLanded, onNeedFunds]
  );

  /** A committed left/right swipe. */
  const trade = useCallback(
    (card: FeedCard, direction: Exclude<SwipeDirection, "up">, sizeUsd: number, leverage: number, take?: string | null) => {
      const copy = tradeCopy(card, direction, sizeUsd, leverage);
      // An optional take rides in the trade's own transaction (an SPL memo indexed under the
      // market, lib/social.ts), so it is provably the take of someone who traded.
      const note = take ? sanitizeTakeText(take) : null;
      const marketKey = card.kind === "perp" ? getMarketPda(card.marketId)[0] : new PublicKey(card.marketPda);
      const signer =
        note && wallet.publicKey
          ? { ...wallet, signAndSend: (tx: Transaction) => wallet.signAndSend(tx.add(buildTakeIx(wallet.publicKey!, marketKey, note, true))) }
          : wallet;
      const contrast = crowdContrastLabel(direction, card.kind, card.sentimentPct);
      const done = contrast ? `${copy.done} · ${contrast}` : copy.done;
      const exec =
        card.kind === "perp"
          ? async () => {
              await ensureFreshPrice(wallet.connection, card.symbol);
              return executePerpSwipe({
                wallet: signer,
                marketId: card.marketId,
                isLong: direction === "right",
                collateralUsd: sizeUsd,
                leverage,
                pythPriceAccount: PYTH_PRICE_ACCOUNTS[card.symbol],
              });
            }
          : async () => {
              const marketPda = new PublicKey(card.marketPda);
              const side = direction === "right" ? "yes" : "no";
              const minOutputMicro = await quoteMinOutputMicro(wallet.connection, marketPda, side, sizeUsd, slippageBps);
              return executePredictionSwipe({
                connection: wallet.connection,
                wallet: signer,
                marketPda,
                side,
                stakeUsd: sizeUsd,
                minOutputMicro,
              });
            };
      void run({ ...copy, done, failed: "trade failed. tap to retry.", exec });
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
        exec: async () => {
          await ensureFreshPrice(wallet.connection, symbol);
          return closePerpPosition({ wallet, marketId, pythPriceAccount: PYTH_PRICE_ACCOUNTS[symbol] });
        },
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

  /**
   * Positions sheet "sell" on an open prediction: swaps every YES (or NO) share back to USDC
   * through pm-AMM (`yesToUsdc` / `noToUsdc`), guarded by a minimum output quoted on the accrued
   * curve less the user's slippage. Before resolution this is how a prediction is closed.
   */
  const sell = useCallback(
    (p: OpenPositionItem) => {
      if (!p.pmAmmMarketPda || (p.side !== "yes" && p.side !== "no") || !wallet.publicKey) return;
      const marketPda = new PublicKey(p.pmAmmMarketPda);
      const side = p.side;
      const sharesMicro = Math.floor(p.sizeUsd * USDC_PRECISION);
      const label = `${p.sizeUsd.toFixed(2)} ${side}`;
      void run({
        pending: `selling ${label}`,
        done: `sold ${label}`,
        failed: "sell failed. tap to retry.",
        exec: async () => {
          const signer = wallet.publicKey!;
          const minOutput = await quoteSellMinOutputMicro(wallet.connection, marketPda, side, sharesMicro, slippageBps);
          const pm = await createReadOnlyPmAmmClient(wallet.connection, PM_AMM_PROGRAM_ID, DEVNET_USDC_MINT);
          const swap = await pm.ix.swap({
            signer,
            market: marketPda,
            direction: side === "yes" ? "yesToUsdc" : "noToUsdc",
            amountIn: sharesMicro,
            minOutput,
          });
          return wallet.signAndSend(
            new Transaction().add(
              ComputeBudgetProgram.setComputeUnitLimit({ units: SELL_COMPUTE_UNITS }),
              createAssociatedTokenAccountIdempotentInstruction(signer, getAssociatedTokenAddressSync(DEVNET_USDC_MINT, signer), signer, DEVNET_USDC_MINT),
              swap
            )
          );
        },
      });
    },
    [run, wallet, slippageBps]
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
        exec: async () => {
          await ensureFreshPrice(wallet.connection, symbol);
          return send(ix);
        },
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
        exec: async () => {
          await ensureFreshPrice(wallet.connection, symbol);
          return send(ix);
        },
      });
    },
    [run, send, wallet.publicKey]
  );

  /**
   * Permanently clears one or more resolved losing prediction positions on-chain by burning the
   * worthless outcome tokens and closing their SPL Token ATAs, reclaiming ~0.002 SOL rent per
   * closed account back to the user's wallet. Strictly verifies on-chain that each market is
   * resolved against the user's side before burning so winning or open shares can never be burned.
   */
  const clearLost = useCallback(
    (items: readonly OpenPositionItem[]) => {
      if (!wallet.publicKey) return;
      const eligible = items.filter(
        (p): p is OpenPositionItem & { pmAmmMarketPda: string; side: "yes" | "no" } =>
          isLostPosition(p) && Boolean(p.pmAmmMarketPda) && (p.side === "yes" || p.side === "no")
      );
      if (eligible.length === 0) return;

      const count = eligible.length;
      const reclaimedSol = (count * ATA_RENT_SOL).toFixed(3);
      const signer = wallet.publicKey;

      void run({
        pending: count === 1 ? "clearing lost position" : `clearing ${count} lost positions`,
        done: count === 1 ? `cleared · +~${reclaimedSol} SOL rent` : `cleared ${count} · +~${reclaimedSol} SOL rent`,
        failed: "clear failed. tap to retry.",
        exec: async () => {
          const pm = await createReadOnlyPmAmmClient(wallet.connection, PM_AMM_PROGRAM_ID, DEVNET_USDC_MINT);
          const targets = eligible.map((p) => {
            const marketKey = new PublicKey(p.pmAmmMarketPda);
            const mint = p.side === "yes" ? pm.yesMint(marketKey) : pm.noMint(marketKey);
            const ata = getAssociatedTokenAddressSync(mint, signer);
            return { marketKey, side: p.side, mint, ata };
          });

          // Belt-and-suspenders on-chain check: verify each market is truly resolved against this side
          // and read the exact live u64 token balance so Burn + CloseAccount never leaves 1 micro-token.
          const [marketStates, ataInfos] = await Promise.all([
            Promise.all(targets.map((t) => pm.fetchMarket(t.marketKey).catch(() => null))),
            (async () => {
              const out: (Awaited<ReturnType<typeof wallet.connection.getAccountInfo>> | null)[] = [];
              for (let i = 0; i < targets.length; i += 100) {
                const slice = targets.slice(i, i + 100).map((t) => t.ata);
                const chunk = await wallet.connection.getMultipleAccountsInfo(slice).catch(() => slice.map(() => null));
                out.push(...chunk);
              }
              return out;
            })(),
          ]);

          const closePairs: { mint: PublicKey; ata: PublicKey; amount: bigint }[] = [];
          for (let i = 0; i < targets.length; i++) {
            const t = targets[i]!;
            const m = marketStates[i];
            const info = ataInfos[i];
            if (!m || !m.resolved || !info) continue;
            const ws = Number(m.winningSide);
            const won = (t.side === "yes" && ws === 1) || (t.side === "no" && ws === 2);
            if (won) continue;
            const amount = info.data.length >= 72 ? info.data.readBigUInt64LE(64) : 0n;
            closePairs.push({ mint: t.mint, ata: t.ata, amount });
          }

          if (closePairs.length === 0) throw new Error("nothing to clear");

          let lastSig = "";
          for (let i = 0; i < closePairs.length; i += CLEAR_LOST_BATCH_SIZE) {
            const batch = closePairs.slice(i, i + CLEAR_LOST_BATCH_SIZE);
            const tx = new Transaction();
            for (const item of batch) {
              if (item.amount > 0n) {
                tx.add(createBurnInstruction(item.ata, item.mint, signer, item.amount));
              }
              tx.add(createCloseAccountInstruction(item.ata, signer, signer));
            }
            lastSig = await wallet.signAndSend(tx);
          }
          return lastSig;
        },
      });
    },
    [run, wallet]
  );

  return { trade, close, claim, sell, clearLost, decrease, setTriggers, executeTrigger };
}
