import { Connection, PublicKey, Transaction } from "@solana/web3.js";
import type { WalletContextState } from "@solana/wallet-adapter-react";
import {
  DEVNET_USDC_MINT,
  PM_AMM_PROGRAM_ID,
  buildClosePositionIx,
  buildOpenPositionIx,
  buildPredictionSwipeIx,
  createReadOnlyPmAmmClient,
} from "@flick/sdk";

/**
 * Returns the Solana Devnet Explorer URL for a transaction signature.
 */
export function devnetExplorerTxUrl(signature: string): string {
  return `https://explorer.solana.com/tx/${signature}?cluster=devnet`;
}

/**
 * Executes a single-signature perp swipe on Solana devnet via `flick_perps::open_position`.
 */
export async function executePerpSwipe(params: {
  connection: Connection;
  wallet: WalletContextState;
  marketId: number;
  isLong: boolean;
  collateralUsd: number;
  leverage: number;
  pythPriceAccount: PublicKey;
}): Promise<string> {
  if (!params.wallet.publicKey || !params.wallet.sendTransaction) {
    throw new Error("wallet not connected");
  }
  const ix = buildOpenPositionIx({
    trader: params.wallet.publicKey,
    marketId: params.marketId,
    isLong: params.isLong,
    collateralUsd: params.collateralUsd,
    leverage: params.leverage,
    pythPriceAccount: params.pythPriceAccount,
  });
  const tx = new Transaction().add(ix);
  const sig = await params.wallet.sendTransaction(tx, params.connection);
  await params.connection.confirmTransaction(sig, "confirmed");
  return sig;
}

/**
 * Executes a single-signature perp close on Solana devnet via `flick_perps::close_position`.
 */
export async function closePerpPosition(params: {
  connection: Connection;
  wallet: WalletContextState;
  marketId: number;
  pythPriceAccount: PublicKey;
}): Promise<string> {
  if (!params.wallet.publicKey || !params.wallet.sendTransaction) {
    throw new Error("wallet not connected");
  }
  const ix = buildClosePositionIx({
    trader: params.wallet.publicKey,
    marketId: params.marketId,
    pythPriceAccount: params.pythPriceAccount,
  });
  const tx = new Transaction().add(ix);
  const sig = await params.wallet.sendTransaction(tx, params.connection);
  await params.connection.confirmTransaction(sig, "confirmed");
  return sig;
}

/**
 * Executes a single-signature prediction swipe on Solana devnet via `$PREDICT` pm-AMM.
 */
export async function executePredictionSwipe(params: {
  connection: Connection;
  wallet: WalletContextState;
  marketPda: PublicKey;
  side: "yes" | "no";
  stakeUsd: number;
  minOutputMicro?: number;
}): Promise<string> {
  if (!params.wallet.publicKey || !params.wallet.sendTransaction) {
    throw new Error("wallet not connected");
  }
  const pmClient = await createReadOnlyPmAmmClient(
    params.connection,
    PM_AMM_PROGRAM_ID,
    DEVNET_USDC_MINT
  );
  const ix = await buildPredictionSwipeIx(
    pmClient,
    params.wallet.publicKey,
    params.marketPda,
    params.side,
    params.stakeUsd,
    params.minOutputMicro ?? 0
  );
  const tx = new Transaction().add(ix);
  const sig = await params.wallet.sendTransaction(tx, params.connection);
  await params.connection.confirmTransaction(sig, "confirmed");
  return sig;
}

/**
 * Requests devnet funds from `/api/faucet` for onboarding.
 */
export async function requestDevnetFunds(walletAddress: string): Promise<{
  ok: boolean;
  solAirdropSignature: string;
  explorerUrl: string;
}> {
  const res = await fetch("/api/faucet", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ wallet: walletAddress }),
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || "faucet failed");
  }
  return res.json();
}
