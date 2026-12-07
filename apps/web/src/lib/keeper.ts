import "server-only";

import type { Wallet } from "@coral-xyz/anchor";
import { Keypair, Transaction, VersionedTransaction } from "@solana/web3.js";

/** The production keeper (public key), whose sports, mirror, and moderation memos the feed reads. */
export const DEFAULT_KEEPER_ADDRESS = "5MBpd9sxTziAYRGJPEkoK82jAQnZNDyF9zaFzLxi7hvp";

/**
 * The server keeper wallet (`KEEPER_SECRET_KEY`, JSON byte array). It pays for oracle refreshes
 * and earns TP/SL keeper rewards; it never holds user funds. Devnet only.
 */
export function keeperKeypair(): Keypair | null {
  const raw = process.env.KEEPER_SECRET_KEY;
  if (!raw) return null;
  try {
    return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(raw) as number[]));
  } catch {
    return null;
  }
}

/**
 * An Anchor-style wallet over a keypair, for the Pyth receiver SDK. Anchor 0.29 only exports its
 * own `Wallet` class from the Node build, which the Next server bundle cannot import.
 */
export function keypairWallet(kp: Keypair): Wallet {
  const sign = <T extends Transaction | VersionedTransaction>(tx: T): T => {
    if (tx instanceof VersionedTransaction) tx.sign([kp]);
    else tx.partialSign(kp);
    return tx;
  };
  return {
    payer: kp,
    publicKey: kp.publicKey,
    signTransaction: async (tx) => sign(tx),
    signAllTransactions: async (txs) => txs.map(sign),
  };
}
