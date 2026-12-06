/**
 * End-to-end Solana devnet verification for `flick_perps`:
 * 1. Fetches pool USDC mint and deployer ATA.
 * 2. Opens a real $10 · 5x LONG SOL position using Pyth's live sponsored SOL/USD PriceUpdateV2 account.
 * 3. Verifies Position PDA on-chain.
 * 4. Closes the position and prints Solana Explorer (devnet) links for both transactions.
 *
 * Run: `pnpm --filter @flick/sdk exec tsx scripts/e2e-devnet.ts`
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
  DEFAULT_FLICK_PERPS_PROGRAM_ID,
  buildClosePositionIx,
  buildOpenPositionIx,
  getMarketPda,
  getPoolPda,
  getPositionPda,
} from "../src/index.js";

/** Official Pyth Solana Receiver sponsored SOL/USD PriceUpdateV2 account (devnet & mainnet). */
const PYTH_SOL_USD_PRICE_ACCOUNT = new PublicKey(
  "7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE"
);

async function main() {
  const rpcUrl = process.env.NEXT_PUBLIC_SOLANA_RPC_URL || "https://api.devnet.solana.com";
  const connection = new Connection(rpcUrl, "confirmed");
  const keypairPath = path.join(os.homedir(), ".config/solana/id.json");
  const trader = Keypair.fromSecretKey(
    Uint8Array.from(JSON.parse(fs.readFileSync(keypairPath, "utf8")))
  );
  const programId = DEFAULT_FLICK_PERPS_PROGRAM_ID;

  const [pool] = getPoolPda(programId);
  const poolInfo = await connection.getAccountInfo(pool);
  if (!poolInfo) {
    throw new Error("Pool not initialized — run scripts/seed-devnet.ts first");
  }
  const usdcMint = new PublicKey(poolInfo.data.subarray(40, 72));
  const [solMarket] = getMarketPda(0, programId);
  const [positionPda] = getPositionPda(solMarket, trader.publicKey, programId);

  console.log("Trader:", trader.publicKey.toBase58());
  console.log("USDC Mint:", usdcMint.toBase58());
  console.log("SOL Market PDA:", solMarket.toBase58());

  // 1. Open $10 · 5x LONG SOL position
  const openIx = buildOpenPositionIx({
    trader: trader.publicKey,
    marketId: 0,
    isLong: true,
    collateralUsd: 10,
    leverage: 5,
    pythPriceAccount: PYTH_SOL_USD_PRICE_ACCOUNT,
    collateralMint: usdcMint,
    programId,
  });

  const openSig = await sendAndConfirmTransaction(
    connection,
    new Transaction().add(openIx),
    [trader]
  );
  console.log("OPENED SOL LONG $10 5x:");
  console.log(`  https://explorer.solana.com/tx/${openSig}?cluster=devnet`);

  const posInfo = await connection.getAccountInfo(positionPda);
  if (!posInfo) throw new Error("Position PDA not found after open_position");
  console.log("Position PDA verified on-chain:", positionPda.toBase58(), `(${posInfo.data.length} bytes)`);

  // 2. Close position
  const closeIx = buildClosePositionIx({
    trader: trader.publicKey,
    marketId: 0,
    pythPriceAccount: PYTH_SOL_USD_PRICE_ACCOUNT,
    collateralMint: usdcMint,
    programId,
  });

  const closeSig = await sendAndConfirmTransaction(
    connection,
    new Transaction().add(closeIx),
    [trader]
  );
  console.log("CLOSED SOL LONG:");
  console.log(`  https://explorer.solana.com/tx/${closeSig}?cluster=devnet`);

  const closedInfo = await connection.getAccountInfo(positionPda);
  if (closedInfo !== null) throw new Error("Position PDA was not closed");
  console.log("Position PDA closed and rent refunded. E2E PERPS PASS.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
