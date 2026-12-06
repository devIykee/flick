/**
 * One-time setup after upgrading `flick_perps`: creates the insurance fund and the volatility
 * state for markets 0, 1, 2. Permissionless (the payer only funds rent) and safe to re-run:
 * accounts that already exist are skipped.
 *
 * Usage:
 *   KEEPER_KEYPAIR=~/.config/solana/id.json \
 *   pnpm --filter @flick/program-tests exec tsx scripts/init-risk-accounts.ts
 */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";

import { Connection, Keypair, Transaction, sendAndConfirmTransaction } from "@solana/web3.js";

import {
  buildInitInsuranceIx,
  buildInitMarketRiskIx,
  getInsurancePda,
  getMarketPda,
  getMarketRiskPda,
} from "@flick/sdk";

async function main() {
  const connection = new Connection(process.env.NEXT_PUBLIC_SOLANA_RPC_URL ?? "https://api.devnet.solana.com", "confirmed");
  const keyPath = (process.env.KEEPER_KEYPAIR ?? "~/.config/solana/id.json").replace(/^~/, homedir());
  const payer = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(keyPath, "utf8")) as number[]));

  const tx = new Transaction();
  if (!(await connection.getAccountInfo(getInsurancePda()[0]))) tx.add(buildInitInsuranceIx({ payer: payer.publicKey }));
  for (const marketId of [0, 1, 2]) {
    if (!(await connection.getAccountInfo(getMarketRiskPda(getMarketPda(marketId)[0])[0]))) {
      tx.add(buildInitMarketRiskIx({ payer: payer.publicKey, marketId }));
    }
  }
  if (tx.instructions.length === 0) return console.log("insurance and market risk accounts already exist");
  const sig = await sendAndConfirmTransaction(connection, tx, [payer], { commitment: "confirmed" });
  console.log(`created ${tx.instructions.length} account(s):`, sig);
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
