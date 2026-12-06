/**
 * Simulates a brand-new user with an empty auto-generated browser Keypair on Solana devnet:
 * 1. Funds the fresh wallet via the exact atomic faucet tx (0.05 SOL + $500 mock USDC).
 * 2. Swipes $10 · 5x LONG SOL on `flick_perps` and closes it.
 * 3. Swipes $10 YES on Flick's live `$PREDICT` pm-AMM market with 400k CU + idempotent YES/NO ATAs.
 *
 * Run: `pnpm --filter @flick/sdk exec tsx scripts/e2e-fresh-wallet.ts`
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import {
  ComputeBudgetProgram,
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  SystemProgram,
  Transaction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  createMintToInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import type { PmAmmClient as PmAmmClientType } from "@pm-amm/sdk";
import {
  DEFAULT_FLICK_PERPS_PROGRAM_ID,
  DEVNET_USDC_MINT,
  PM_AMM_PROGRAM_ID,
  PYTH_PRICE_ACCOUNTS,
  USDC_PRECISION,
  buildClosePositionIx,
  buildOpenPositionIx,
} from "../src/index.js";

const require = createRequire(import.meta.url);
const { PmAmmClient } = require("@pm-amm/sdk") as { PmAmmClient: typeof PmAmmClientType };

const LIVE_SOL_PREDICT_MARKET = new PublicKey("ivPMNESLS68BQkmnqyZt8yDuDz3i3a3jQLrK3BVcndA");

async function main() {
  const rpcUrl = process.env.NEXT_PUBLIC_SOLANA_RPC_URL || "https://api.devnet.solana.com";
  const connection = new Connection(rpcUrl, "confirmed");
  const authority = Keypair.fromSecretKey(
    Uint8Array.from(JSON.parse(fs.readFileSync(path.join(os.homedir(), ".config/solana/id.json"), "utf8")))
  );

  // Brand-new auto-generated user wallet (0 SOL, 0 USDC, 0 ATAs)
  const user = Keypair.generate();
  console.log("Fresh auto-generated user wallet:", user.publicKey.toBase58());

  // 1. Atomic faucet tx (exact mirror of POST /api/faucet)
  const userUsdcAta = getAssociatedTokenAddressSync(DEVNET_USDC_MINT, user.publicKey);
  const faucetTx = new Transaction().add(
    SystemProgram.transfer({
      fromPubkey: authority.publicKey,
      toPubkey: user.publicKey,
      lamports: Math.round(0.05 * LAMPORTS_PER_SOL),
    }),
    createAssociatedTokenAccountIdempotentInstruction(
      authority.publicKey,
      userUsdcAta,
      user.publicKey,
      DEVNET_USDC_MINT
    ),
    createMintToInstruction(
      DEVNET_USDC_MINT,
      userUsdcAta,
      authority.publicKey,
      500n * BigInt(USDC_PRECISION)
    )
  );
  const faucetSig = await sendAndConfirmTransaction(connection, faucetTx, [authority]);
  console.log("1. FAUCET FUNDED (0.05 SOL + $500 USDC):", faucetSig);

  // 2. Perp swipe: open + close SOL LONG $10 5x
  const openIx = buildOpenPositionIx({
    trader: user.publicKey,
    marketId: 0,
    isLong: true,
    collateralUsd: 10,
    leverage: 5,
    pythPriceAccount: PYTH_PRICE_ACCOUNTS.SOL,
    collateralMint: DEVNET_USDC_MINT,
    programId: DEFAULT_FLICK_PERPS_PROGRAM_ID,
  });
  const openSig = await sendAndConfirmTransaction(connection, new Transaction().add(openIx), [user]);
  console.log("2a. FRESH WALLET PERP OPEN:", openSig);

  const closeIx = buildClosePositionIx({
    trader: user.publicKey,
    marketId: 0,
    pythPriceAccount: PYTH_PRICE_ACCOUNTS.SOL,
    collateralMint: DEVNET_USDC_MINT,
    programId: DEFAULT_FLICK_PERPS_PROGRAM_ID,
  });
  const closeSig = await sendAndConfirmTransaction(connection, new Transaction().add(closeIx), [user]);
  console.log("2b. FRESH WALLET PERP CLOSE:", closeSig);

  // 3. Prediction swipe on live $PREDICT pm-AMM (exact mirror of lib/flick.ts executePredictionSwipe)
  const pm = PmAmmClient.readOnly(connection, PM_AMM_PROGRAM_ID, DEVNET_USDC_MINT);
  const yesMint = pm.yesMint(LIVE_SOL_PREDICT_MARKET);
  const noMint = pm.noMint(LIVE_SOL_PREDICT_MARKET);
  const userYesAta = getAssociatedTokenAddressSync(yesMint, user.publicKey);
  const userNoAta = getAssociatedTokenAddressSync(noMint, user.publicKey);

  const swapIx = await pm.ix.swap({
    signer: user.publicKey,
    market: LIVE_SOL_PREDICT_MARKET,
    direction: "usdcToYes",
    amountIn: 10 * USDC_PRECISION,
    minOutput: 0,
  });

  const predTx = new Transaction().add(
    ComputeBudgetProgram.setComputeUnitLimit({ units: 1_000_000 }),
    createAssociatedTokenAccountIdempotentInstruction(user.publicKey, userYesAta, user.publicKey, yesMint),
    createAssociatedTokenAccountIdempotentInstruction(user.publicKey, userNoAta, user.publicKey, noMint),
    swapIx
  );
  const predSig = await sendAndConfirmTransaction(connection, predTx, [user]);
  console.log("3. FRESH WALLET $PREDICT PM-AMM YES SWIPE:", predSig);

  const yesBal = await connection.getTokenAccountBalance(userYesAta);
  console.log("   YES tokens received:", Number(yesBal.value.amount) / USDC_PRECISION);
  console.log("\nFRESH AUTO-WALLET FULL E2E PASS.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
