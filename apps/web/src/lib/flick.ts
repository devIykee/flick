import { Connection, PublicKey, Transaction } from "@solana/web3.js";
import {
  DEVNET_USDC_MINT,
  PM_AMM_PROGRAM_ID,
  buildClosePositionIx,
  buildOpenPositionIx,
  buildPredictionSwipeIx,
  createReadOnlyPmAmmClient,
} from "@flick/sdk";
import type { FlickWalletContextValue } from "@/components/WalletProvider";

/**
 * Returns the Solana Devnet Explorer URL for a transaction signature.
 */
export function devnetExplorerTxUrl(signature: string): string {
  return `https://explorer.solana.com/tx/${signature}?cluster=devnet`;
}

/**
 * Executes a silent, single-flick perp swipe on Solana devnet via `flick_perps::open_position`.
 */
export async function executePerpSwipe(params: {
  wallet: FlickWalletContextValue;
  marketId: number;
  isLong: boolean;
  collateralUsd: number;
  leverage: number;
  pythPriceAccount: PublicKey;
}): Promise<string> {
  if (!params.wallet.publicKey) {
    throw new Error("wallet not ready");
  }
  const ix = buildOpenPositionIx({
    trader: params.wallet.publicKey,
    marketId: params.marketId,
    isLong: params.isLong,
    collateralUsd: params.collateralUsd,
    leverage: params.leverage,
    pythPriceAccount: params.pythPriceAccount,
  });
  return params.wallet.signAndSend(new Transaction().add(ix));
}

/**
 * Executes a silent perp close on Solana devnet via `flick_perps::close_position`.
 */
export async function closePerpPosition(params: {
  wallet: FlickWalletContextValue;
  marketId: number;
  pythPriceAccount: PublicKey;
}): Promise<string> {
  if (!params.wallet.publicKey) {
    throw new Error("wallet not ready");
  }
  const ix = buildClosePositionIx({
    trader: params.wallet.publicKey,
    marketId: params.marketId,
    pythPriceAccount: params.pythPriceAccount,
  });
  return params.wallet.signAndSend(new Transaction().add(ix));
}

/**
 * Executes a silent, single-flick prediction swipe on Solana devnet via `$PREDICT` pm-AMM.
 */
export async function executePredictionSwipe(params: {
  connection: Connection;
  wallet: FlickWalletContextValue;
  marketPda: PublicKey;
  side: "yes" | "no";
  stakeUsd: number;
  minOutputMicro?: number;
}): Promise<string> {
  if (!params.wallet.publicKey) {
    throw new Error("wallet not ready");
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
  return params.wallet.signAndSend(new Transaction().add(ix));
}
