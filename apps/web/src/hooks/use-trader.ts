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
import { SPEEDS, useSettings, type SlippageBps, type Speed } from "@/components/settings-provider";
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
import { diagnoseTxError, type TxDomain } from "@/lib/tx-error";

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
 * 20 s (or `forcePush` is true), asks `/api/push-prices` to post a new verified update and waits
 * for it (up to 8 s). Throws "price is updating" when it stays stale, instead of sending a
 * transaction the program would reject with `OraclePriceStale`.
 */
async function ensureFreshPrice(
  connection: Parameters<typeof fetchPythPricesOnChain>[0],
  symbol: keyof typeof PYTH_PRICE_ACCOUNTS,
  forcePush = false
) {
  const age = async () => {
    const snap = (await fetchPythPricesOnChain(connection).catch(() => null))?.[symbol];
    return snap ? Date.now() / 1000 - snap.publishTime : Infinity;
  };
  if (!forcePush && (await age()) <= FRESH_SECS) return;
  await fetch("/api/push-prices", { method: "POST" }).catch(() => undefined);
  const deadline = Date.now() + 8_000;
  while (Date.now() < deadline) {
    if ((await age()) <= FRESH_SECS) return;
    await new Promise((r) => setTimeout(r, 1_000));
  }
  throw new Error("price is updating");
}

interface JobOverrides {
  slippageBps?: SlippageBps;
  speed?: Speed;
  sizeUsd?: number;
  forceOraclePush?: boolean;
}

interface Job {
  domain: TxDomain;
  pending: string | ((overrides: JobOverrides) => string);
  done: string | ((overrides: JobOverrides) => string);
  failed: string;
  sizeUsd?: number;
  canReduceSize?: boolean;
  /** Optional 1-tap full close handler offered if a partial close fails margin checks. */
  onCloseFull?: () => void;
  exec: (overrides: JobOverrides) => Promise<string>;
}

/**
 * Sends trades from the embedded wallet and narrates them in toasts (docs/ui.md trade states).
 * Never blocks the feed: every failure is diagnosed into a plain-English reason paired with a
 * 1-tap button that resolves the underlying issue (claim devnet funds & retry, raise slippage &
 * re-quote, boost priority fee & resend, refresh oracle, halve size, close 100%, or refresh).
 *
 * @param onLanded - Called after any confirmed transaction (refresh positions, balances).
 * @param onRefreshFeed - Optional callback to refresh the feed when a market has expired/paused.
 */
export function useTrader(onLanded: () => void, onRefreshFeed?: () => void) {
  const baseWallet = useFlickWallet();
  const balances = useBalances();
  const toast = useToast();
  const { settings, update: updateSettings } = useSettings();
  const { speed, slippageBps } = settings;

  const signAndSendWithSpeed = useCallback(
    (tx: Transaction, speedOverride?: Speed) =>
      enqueue(async () => {
        if (!baseWallet.publicKey) throw new Error("wallet not ready");
        const activeSpeed = speedOverride ?? speed;
        const sig = await sendAndConfirm(baseWallet.connection, withPriorityFee(tx, SPEEDS[activeSpeed]), {
          publicKey: baseWallet.publicKey,
          signMessage: baseWallet.signMessage,
        });
        void balances.refresh();
        return sig;
      }),
    [baseWallet, speed, balances]
  );

  // Every trade below signs through this wallet: priority fee, serialized queue, and 429-resilient sender.
  const wallet = useMemo(
    () => ({
      ...baseWallet,
      signAndSend: (tx: Transaction) => signAndSendWithSpeed(tx),
      signAndSendWithSpeed,
    }),
    [baseWallet, signAndSendWithSpeed]
  );

  const run = useCallback(
    async function runJob(job: Job, overrides: JobOverrides = {}): Promise<void> {
      const effectiveSize = overrides.sizeUsd ?? job.sizeUsd;
      const effectiveSlippage = overrides.slippageBps ?? slippageBps;
      const effectiveSpeed = overrides.speed ?? speed;
      const pendingText = typeof job.pending === "function" ? job.pending(overrides) : job.pending;
      const doneText = typeof job.done === "function" ? job.done(overrides) : job.done;

      toast.show({ tone: "neutral", text: pendingText, spinner: true });
      try {
        const sig = await job.exec(overrides);
        toast.show({
          tone: "long",
          text: doneText,
          link: { label: "view tx", href: devnetExplorerTxUrl(sig) },
          autoDismissMs: CONFIRMED_MS,
        });
        onLanded();
      } catch (err) {
        const diag = diagnoseTxError(err, {
          domain: job.domain,
          sizeUsd: effectiveSize,
          canReduceSize: job.canReduceSize,
          canCloseFull: Boolean(job.onCloseFull),
          slippageBps: effectiveSlippage,
          speed: effectiveSpeed,
          solBalance: balances.loaded ? balances.sol : undefined,
          usdcBalance: balances.loaded ? balances.usdc : undefined,
          fallbackTitle: job.failed,
        });

        const fundAndRetry = async () => {
          const pending = toast.show({
            tone: "neutral",
            text: diag.fixKind === "fund_sol" ? "claiming devnet SOL…" : "claiming $500 devnet USDC…",
            spinner: true,
          });
          try {
            await baseWallet.fundWallet();
            await balances.refresh();
            toast.hide(pending);
            void runJob(job, overrides);
          } catch (faucetErr) {
            toast.hide(pending);
            const fDiag = diagnoseTxError(faucetErr, {
              domain: "generic",
              fallbackTitle: "Devnet faucet is busy",
            });
            toast.show({
              tone: "short",
              text: fDiag.title,
              detail: fDiag.detail ?? "Tap to try the faucet again.",
              action: { label: "Retry", onPress: () => void fundAndRetry() },
            });
          }
        };

        const runFix = () => {
          switch (diag.fixKind) {
            case "fund_usdc":
            case "fund_sol":
              void fundAndRetry();
              return;
            case "bump_slippage":
              if (diag.nextSlippageBps) {
                updateSettings({ slippageBps: diag.nextSlippageBps });
                void runJob(job, { ...overrides, slippageBps: diag.nextSlippageBps });
              } else {
                void runJob(job, overrides);
              }
              return;
            case "boost_speed":
              if (diag.nextSpeed) {
                updateSettings({ speed: diag.nextSpeed });
                void runJob(job, { ...overrides, speed: diag.nextSpeed });
              } else {
                void runJob(job, overrides);
              }
              return;
            case "refresh_oracle":
              void runJob(job, { ...overrides, forceOraclePush: true });
              return;
            case "reduce_size":
              if (diag.suggestedSizeUsd) {
                void runJob(job, { ...overrides, sizeUsd: diag.suggestedSizeUsd });
              } else {
                void runJob(job, overrides);
              }
              return;
            case "close_full":
              if (job.onCloseFull) {
                job.onCloseFull();
              } else {
                void runJob(job, overrides);
              }
              return;
            case "refresh_feed":
            case "check_tx":
              onLanded();
              onRefreshFeed?.();
              void balances.refresh();
              toast.show({ tone: "neutral", text: "refreshed live market state", autoDismissMs: 2200 });
              return;
            case "retry":
            default:
              void runJob(job, overrides);
          }
        };

        toast.show({
          tone: "short",
          text: diag.title,
          detail: diag.detail,
          link: diag.signature ? { label: "check tx", href: devnetExplorerTxUrl(diag.signature) } : undefined,
          action: { label: diag.actionLabel, onPress: runFix },
        });
      }
    },
    [toast, onLanded, onRefreshFeed, baseWallet, balances, slippageBps, speed, updateSettings]
  );

  /** A committed left/right swipe. */
  const trade = useCallback(
    (card: FeedCard, direction: Exclude<SwipeDirection, "up">, sizeUsd: number, leverage: number, take?: string | null) => {
      // An optional take rides in the trade's own transaction (an SPL memo indexed under the
      // market, lib/social.ts), so it is provably the take of someone who traded.
      const note = take ? sanitizeTakeText(take) : null;
      const marketKey = card.kind === "perp" ? getMarketPda(card.marketId)[0] : new PublicKey(card.marketPda);
      const contrast = crowdContrastLabel(direction, card.kind, card.sentimentPct);

      const buildSigner = (speedOverride?: Speed) => {
        const send = (tx: Transaction) => wallet.signAndSendWithSpeed(tx, speedOverride);
        return note && wallet.publicKey
          ? { ...wallet, signAndSend: (tx: Transaction) => send(tx.add(buildTakeIx(wallet.publicKey!, marketKey, note, true))) }
          : { ...wallet, signAndSend: send };
      };

      const exec =
        card.kind === "perp"
          ? async (ov: JobOverrides) => {
              const activeSize = ov.sizeUsd ?? sizeUsd;
              await ensureFreshPrice(wallet.connection, card.symbol, ov.forceOraclePush);
              return executePerpSwipe({
                wallet: buildSigner(ov.speed),
                marketId: card.marketId,
                isLong: direction === "right",
                collateralUsd: activeSize,
                leverage,
                pythPriceAccount: PYTH_PRICE_ACCOUNTS[card.symbol],
              });
            }
          : async (ov: JobOverrides) => {
              const activeSize = ov.sizeUsd ?? sizeUsd;
              const activeSlippage = ov.slippageBps ?? slippageBps;
              const marketPda = new PublicKey(card.marketPda);
              const side = direction === "right" ? "yes" : "no";
              const minOutputMicro = await quoteMinOutputMicro(wallet.connection, marketPda, side, activeSize, activeSlippage);
              return executePredictionSwipe({
                connection: wallet.connection,
                wallet: buildSigner(ov.speed),
                marketPda,
                side,
                stakeUsd: activeSize,
                minOutputMicro,
              });
            };
      void run({
        domain: card.kind === "perp" ? "perp" : "prediction",
        pending: (ov) => tradeCopy(card, direction, ov.sizeUsd ?? sizeUsd, leverage).pending,
        done: (ov) => {
          const base = tradeCopy(card, direction, ov.sizeUsd ?? sizeUsd, leverage).done;
          return contrast ? `${base} · ${contrast}` : base;
        },
        failed: "Trade failed",
        sizeUsd,
        canReduceSize: true,
        exec,
      });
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
        domain: "perp",
        pending: `closing ${p.title}`,
        done: `closed ${p.title}`,
        failed: "Couldn't close position",
        exec: async (ov) => {
          await ensureFreshPrice(wallet.connection, symbol, ov.forceOraclePush);
          return closePerpPosition({
            wallet: { ...wallet, signAndSend: (tx) => wallet.signAndSendWithSpeed(tx, ov.speed) },
            marketId,
            pythPriceAccount: PYTH_PRICE_ACCOUNTS[symbol],
          });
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
        domain: "prediction",
        pending: `claiming ${amount}`,
        done: `claimed ${amount}`,
        failed: "Couldn't claim payout",
        exec: (ov) =>
          claimPredictionWinnings({
            connection: wallet.connection,
            wallet: { ...wallet, signAndSend: (tx) => wallet.signAndSendWithSpeed(tx, ov.speed) },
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
        domain: "prediction",
        pending: `selling ${label}`,
        done: `sold ${label}`,
        failed: "Couldn't sell shares",
        exec: async (ov) => {
          const signer = wallet.publicKey!;
          const activeSlippage = ov.slippageBps ?? slippageBps;
          const minOutput = await quoteSellMinOutputMicro(wallet.connection, marketPda, side, sharesMicro, activeSlippage);
          const pm = await createReadOnlyPmAmmClient(wallet.connection, PM_AMM_PROGRAM_ID, DEVNET_USDC_MINT);
          const swap = await pm.ix.swap({
            signer,
            market: marketPda,
            direction: side === "yes" ? "yesToUsdc" : "noToUsdc",
            amountIn: sharesMicro,
            minOutput,
          });
          return wallet.signAndSendWithSpeed(
            new Transaction().add(
              ComputeBudgetProgram.setComputeUnitLimit({ units: SELL_COMPUTE_UNITS }),
              createAssociatedTokenAccountIdempotentInstruction(signer, getAssociatedTokenAddressSync(DEVNET_USDC_MINT, signer), signer, DEVNET_USDC_MINT),
              swap
            ),
            ov.speed
          );
        },
      });
    },
    [run, wallet, slippageBps]
  );

  const send = useCallback(
    (ix: TransactionInstruction, speedOverride?: Speed) => {
      if (!wallet.publicKey) throw new Error("wallet not ready");
      return wallet.signAndSendWithSpeed(new Transaction().add(ix), speedOverride);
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
        domain: "perp",
        pending: `closing ${pct}% of ${symbol}`,
        done: `closed ${pct}% of ${symbol}`,
        failed: "Partial close failed",
        onCloseFull: () => close(p),
        exec: async (ov) => {
          await ensureFreshPrice(wallet.connection, symbol, ov.forceOraclePush);
          return send(ix, ov.speed);
        },
      });
    },
    [run, send, close, wallet.publicKey, wallet.connection]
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
        domain: "perp",
        pending: clearing ? "removing tp/sl" : "setting tp/sl",
        done: clearing ? "tp/sl removed" : "tp/sl set",
        failed: "Couldn't update TP/SL",
        exec: (ov) => send(ix, ov.speed),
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
        domain: "perp",
        pending: `${kind} hit · closing ${symbol}`,
        done: `closed ${symbol}`,
        failed: "Trigger close failed",
        exec: async (ov) => {
          await ensureFreshPrice(wallet.connection, symbol, ov.forceOraclePush);
          return send(ix, ov.speed);
        },
      });
    },
    [run, send, wallet.publicKey, wallet.connection]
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
        domain: "memo",
        pending: count === 1 ? "clearing lost position" : `clearing ${count} lost positions`,
        done: count === 1 ? `cleared · +~${reclaimedSol} SOL rent` : `cleared ${count} · +~${reclaimedSol} SOL rent`,
        failed: "Couldn't clear lost position",
        exec: async (ov) => {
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
            lastSig = await wallet.signAndSendWithSpeed(tx, ov.speed);
          }
          return lastSig;
        },
      });
    },
    [run, wallet]
  );

  return { trade, close, claim, sell, clearLost, decrease, setTriggers, executeTrigger };
}
