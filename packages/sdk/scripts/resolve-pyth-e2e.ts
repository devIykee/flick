/**
 * Permissionlessly resolves our trustless Pyth-governed `$PREDICT` pm-AMM market
 * (`D2fFxLSL2UgT4YpJM25AsQUtMMrLhovmAbDy5AzFwXCA`) on Solana devnet via
 * `flick_resolver::resolve_with_pyth` using the canonical Pyth SOL/USD Push Oracle PDA.
 *
 * Run: `pnpm --filter @flick/sdk exec tsx scripts/resolve-pyth-e2e.ts [marketPda]`
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  Connection,
  Keypair,
  PublicKey,
  Transaction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import {
  DEFAULT_FLICK_RESOLVER_PROGRAM_ID,
  PM_AMM_PROGRAM_ID,
  PYTH_PRICE_ACCOUNTS,
  buildResolveWithPythIx,
} from "../src/index.js";

const DEFAULT_PYTH_MARKET = "D2fFxLSL2UgT4YpJM25AsQUtMMrLhovmAbDy5AzFwXCA";

async function main() {
  const marketPda = new PublicKey(process.argv[2] || DEFAULT_PYTH_MARKET);
  const rpcUrl = process.env.NEXT_PUBLIC_SOLANA_RPC_URL || "https://api.devnet.solana.com";
  const connection = new Connection(rpcUrl, "confirmed");
  const caller = Keypair.fromSecretKey(
    Uint8Array.from(JSON.parse(fs.readFileSync(path.join(os.homedir(), ".config/solana/id.json"), "utf8")))
  );

  // Wait up to 35s if devnet Pyth SOL tick is currently > 28s old
  for (let attempt = 0; attempt < 8; attempt++) {
    const info = await connection.getAccountInfo(PYTH_PRICE_ACCOUNTS.SOL);
    if (info && info.data.length >= 133) {
      const pubTime = Number(info.data.readBigInt64LE(41 + 52));
      const age = Math.floor(Date.now() / 1000) - pubTime;
      if (age <= 25) break;
      console.log(`Pyth devnet SOL age=${age}s, waiting 5s for fresh push tick...`);
    }
    await new Promise((r) => setTimeout(r, 5000));
  }

  const ix = buildResolveWithPythIx(
    marketPda,
    PYTH_PRICE_ACCOUNTS.SOL,
    DEFAULT_FLICK_RESOLVER_PROGRAM_ID,
    PM_AMM_PROGRAM_ID
  );

  const sig = await sendAndConfirmTransaction(connection, new Transaction().add(ix), [caller]);
  console.log("PERMISSIONLESS PYTH CPI RESOLUTION CONFIRMED:");
  console.log("  Market PDA:", marketPda.toBase58());
  console.log(`  TX: https://explorer.solana.com/tx/${sig}?cluster=devnet`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
