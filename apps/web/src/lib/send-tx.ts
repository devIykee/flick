import type { Connection, Keypair, PublicKey, Transaction } from "@solana/web3.js";

import { assertAllowedTransaction } from "./key-vault";

/** Non-extractable browser VaultSigner interface. */
export interface AsyncTxSigner {
  readonly publicKey: PublicKey;
  signMessage: (message: Uint8Array) => Promise<Uint8Array>;
}

/** Either a raw Keypair (server/scripts) or a non-extractable browser VaultSigner. */
export type TxSigner = Keypair | AsyncTxSigner;

function isAsyncSigner(signer: TxSigner): signer is AsyncTxSigner {
  return "signMessage" in signer && typeof signer.signMessage === "function";
}

/**
 * Signs, sends and confirms over HTTP, tolerant of public-RPC rate limits (HTTP 429).
 *
 * The wallet provider's own sender treats any failed status read as a failed trade, so on public
 * devnet RPC a close that landed was often reported as failed. Here a failed read only slows the
 * polling down; the result is a failure only when the chain says so, the blockhash expires, or
 * nothing is known after 45 s (reported as "not confirmed yet", with the signature).
 */
export async function sendAndConfirm(connection: Connection, tx: Transaction, signer: TxSigner): Promise<string> {
  if (isAsyncSigner(signer)) {
    assertAllowedTransaction(tx);
  }
  const { blockhash, lastValidBlockHeight } = await retry(() => connection.getLatestBlockhash("confirmed"));
  tx.recentBlockhash = blockhash;
  tx.feePayer = signer.publicKey;
  if (isAsyncSigner(signer)) {
    const sigBytes = await signer.signMessage(tx.serializeMessage());
    tx.addSignature(signer.publicKey, Buffer.from(sigBytes));
  } else {
    tx.sign(signer);
  }
  const raw = tx.serialize();
  // Preflight stays on: a program error (stale price, unhealthy position, slippage) fails fast with its logs.
  let sig: string;
  try {
    sig = await retry(
      () => connection.sendRawTransaction(raw, { skipPreflight: false, preflightCommitment: "confirmed", maxRetries: 3 }),
      (err) => /429|Too Many Requests|fetch failed|ECONNRESET|timed out/i.test(String(err))
    );
  } catch (err) {
    // Preserve Solana preflight logs on the thrown Error so callers can show the exact Anchor / SPL reason.
    const logs = await extractLogs(err, connection);
    if (logs.length > 0 && err instanceof Error) {
      const enriched = new Error(`${err.message}\n${logs.join("\n")}`) as Error & { logs?: string[] };
      enriched.logs = logs;
      throw enriched;
    }
    throw err;
  }

  const deadline = Date.now() + 45_000;
  let delay = 500;
  while (Date.now() < deadline) {
    const status = await connection
      .getSignatureStatuses([sig])
      .then(({ value }) => value[0])
      .catch(() => undefined);
    if (status?.err) throw new Error(`transaction failed: ${JSON.stringify(status.err)}`);
    if (status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized") return sig;
    const height = await connection.getBlockHeight("confirmed").catch(() => 0);
    if (height > lastValidBlockHeight) throw new Error("transaction expired before confirmation");
    await new Promise((r) => setTimeout(r, delay));
    delay = Math.min(delay * 1.5, 2_000);
  }
  throw new Error(`transaction not confirmed yet: ${sig}`);
}

async function extractLogs(err: unknown, connection: Connection): Promise<string[]> {
  if (!err || typeof err !== "object") return [];
  const rec = err as {
    logs?: unknown;
    transactionLogs?: unknown;
    transactionError?: { logs?: unknown };
    getLogs?: (conn: Connection) => Promise<string[]>;
  };
  const direct = rec.logs ?? rec.transactionLogs ?? rec.transactionError?.logs;
  if (Array.isArray(direct) && direct.length > 0) {
    return direct.filter((l): l is string => typeof l === "string");
  }
  if (typeof rec.getLogs === "function") {
    try {
      const fetched = await Promise.race([
        rec.getLogs(connection),
        new Promise<string[]>((resolve) => setTimeout(() => resolve([]), 2_000)),
      ]);
      if (Array.isArray(fetched)) return fetched.filter((l): l is string => typeof l === "string");
    } catch {
      // Ignore secondary RPC lookup failure.
    }
  }
  return [];
}

/** Retries `fn` up to 4 times with backoff while `retryable(err)` (default: always). */
async function retry<T>(fn: () => Promise<T>, retryable: (err: unknown) => boolean = () => true): Promise<T> {
  let wait = 400;
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      if (attempt >= 3 || !retryable(err)) throw err;
      await new Promise((r) => setTimeout(r, wait));
      wait *= 2;
    }
  }
}
