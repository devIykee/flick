import {
  ComputeBudgetProgram,
  Connection,
  PublicKey,
  Transaction,
} from "@solana/web3.js";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import {
  DEVNET_USDC_MINT,
  PM_AMM_PROGRAM_ID,
  buildClosePositionIx,
  buildOpenPositionIx,
  buildPredictionSwipeIx,
  createReadOnlyPmAmmClient,
} from "@flick/sdk";
import type { FlickWalletContextValue } from "@/components/WalletProvider";

/** Compute unit budget for 2 idempotent ATA creations + pm-AMM fixed-point Newton swap (1M CU). */
const PM_AMM_COMPUTE_UNITS = 1_000_000;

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
 * Prepends 400k CU budget + idempotent YES/NO ATA creation so brand-new auto-generated
 * wallets succeed on their very first prediction swipe.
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
  const signer = params.wallet.publicKey;
  const pmClient = await createReadOnlyPmAmmClient(
    params.connection,
    PM_AMM_PROGRAM_ID,
    DEVNET_USDC_MINT
  );

  const yesMint = pmClient.yesMint(params.marketPda);
  const noMint = pmClient.noMint(params.marketPda);
  const userYesAta = getAssociatedTokenAddressSync(yesMint, signer);
  const userNoAta = getAssociatedTokenAddressSync(noMint, signer);

  const swapIx = await buildPredictionSwipeIx(
    pmClient,
    signer,
    params.marketPda,
    params.side,
    params.stakeUsd,
    params.minOutputMicro ?? 0
  );

  const tx = new Transaction().add(
    ComputeBudgetProgram.setComputeUnitLimit({ units: PM_AMM_COMPUTE_UNITS }),
    createAssociatedTokenAccountIdempotentInstruction(signer, userYesAta, signer, yesMint),
    createAssociatedTokenAccountIdempotentInstruction(signer, userNoAta, signer, noMint),
    swapIx
  );
  return params.wallet.signAndSend(tx);
}
