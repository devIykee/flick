import type { Connection, Keypair, Transaction } from "@solana/web3.js";

/**
 * Signs, sends and confirms over HTTP, tolerant of public-RPC rate limits (HTTP 429).
 *
 * The wallet provider's own sender treats any failed status read as a failed trade, so on public
 * devnet RPC a close that landed was often reported as failed. Here a failed read only slows the
 * polling down; the result is a failure only when the chain says so, the blockhash expires, or
 * nothing is known after 45 s (reported as "not confirmed yet", with the signature).
 */
export async function sendAndConfirm(connection: Connection, tx: Transaction, signer: Keypair): Promise<string> {
  const { blockhash, lastValidBlockHeight } = await retry(() => connection.getLatestBlockhash("confirmed"));
  tx.recentBlockhash = blockhash;
  tx.feePayer = signer.publicKey;
  tx.sign(signer);
  const raw = tx.serialize();
  // Preflight stays on: a program error (stale price, unhealthy position) fails fast with its logs.
  const sig = await retry(() =>
    connection.sendRawTransaction(raw, { skipPreflight: false, preflightCommitment: "confirmed", maxRetries: 3 })
  , (err) => /429|Too Many Requests|fetch failed|ECONNRESET|timed out/i.test(String(err)));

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
