import { DEVNET_USDC_MINT } from "@flick/sdk";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  createCloseAccountInstruction,
  createTransferInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { SystemProgram, Transaction, type PublicKey } from "@solana/web3.js";

import type { FlickWalletContextValue } from "@/components/WalletProvider";

/** Base fee per signature; the SOL sweep keeps exactly this back. */
const FEE_LAMPORTS = 5_000;

/**
 * Moves everything the embedded wallet holds to `to`: all mock USDC (closing the old token
 * account so its rent goes along) and then all SOL. Open positions cannot move (perp positions are
 * PDAs keyed by the owner), so callers block on those first.
 *
 * @returns the transaction signatures, USDC first.
 */
export async function sweepWallet(wallet: FlickWalletContextValue, to: PublicKey): Promise<string[]> {
  const from = wallet.publicKey;
  if (!from) throw new Error("wallet not ready");
  if (from.equals(to)) return [];
  const { connection } = wallet;
  const sigs: string[] = [];

  const fromAta = getAssociatedTokenAddressSync(DEVNET_USDC_MINT, from);
  const usdc = await connection.getTokenAccountBalance(fromAta).catch(() => null);
  if (usdc) {
    const toAta = getAssociatedTokenAddressSync(DEVNET_USDC_MINT, to);
    const tx = new Transaction().add(createAssociatedTokenAccountIdempotentInstruction(from, toAta, to, DEVNET_USDC_MINT));
    const amount = BigInt(usdc.value.amount);
    if (amount > 0n) tx.add(createTransferInstruction(fromAta, toAta, from, amount));
    tx.add(createCloseAccountInstruction(fromAta, to, from));
    sigs.push(await wallet.signAndSend(tx));
  }

  const lamports = await connection.getBalance(from, "confirmed");
  if (lamports > FEE_LAMPORTS) {
    sigs.push(
      await wallet.signAndSend(
        new Transaction().add(SystemProgram.transfer({ fromPubkey: from, toPubkey: to, lamports: lamports - FEE_LAMPORTS }))
      )
    );
  }
  return sigs;
}
