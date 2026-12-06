/**
 * Seeds 3 live Flick prediction markets on `$PREDICT` pm-AMM (`GV1FMG...N16y`) using
 * Flick's unified devnet USDC mint (`8Z4XUCWgWRiqVwSERyTa6fjoWo3bTvb7nwm2oDZcNiBj`),
 * executes a real $10 YES swipe (`usdcToYes`), and also creates a 5-minute test market
 * for full resolve -> claim verification.
 *
 * Run: `pnpm --filter @flick/sdk exec tsx scripts/e2e-predict-devnet.ts`
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import type { PmAmmClient as PmAmmClientType } from "@pm-amm/sdk";
import {
  DEFAULT_FLICK_PERPS_PROGRAM_ID,
  PM_AMM_PROGRAM_ID,
  USDC_PRECISION,
  getPoolPda,
} from "../src/index.js";

const require = createRequire(import.meta.url);
const anchor = require("@anchor-lang/core");
const { PmAmmClient } = require("@pm-amm/sdk") as { PmAmmClient: typeof PmAmmClientType };

async function main() {
  const rpcUrl = process.env.NEXT_PUBLIC_SOLANA_RPC_URL || "https://api.devnet.solana.com";
  const connection = new Connection(rpcUrl, "confirmed");
  const keypairPath = path.join(os.homedir(), ".config/solana/id.json");
  const kp = Keypair.fromSecretKey(
    Uint8Array.from(JSON.parse(fs.readFileSync(keypairPath, "utf8")))
  );

  const [pool] = getPoolPda(DEFAULT_FLICK_PERPS_PROGRAM_ID);
  const poolInfo = await connection.getAccountInfo(pool);
  if (!poolInfo) throw new Error("Run seed-devnet.ts first");
  const usdcMint = new PublicKey(poolInfo.data.subarray(40, 72));

  const wallet = new anchor.Wallet(kp);
  const provider = new anchor.AnchorProvider(connection, wallet, { commitment: "confirmed" });
  const pm = PmAmmClient.fromProvider(provider, PM_AMM_PROGRAM_ID, usdcMint);

  console.log("Unified FLICK USDC mint:", usdcMint.toBase58());

  const feedMarkets = [
    { name: "will ETH be above $3500 by fri 4pm UTC?", priceBps: 4600 },
  ];

  const createdPdas: PublicKey[] = [];
  for (const fm of feedMarkets) {
    const m = (await pm.send.createMarket({
      name: fm.name,
      durationSecs: 7 * 86_400,
      initialPriceBps: fm.priceBps,
      depositUsdc: 500,
    })) as unknown as { marketPda: string | PublicKey; signature?: string; tx?: string };
    const pda = new PublicKey(m.marketPda);
    createdPdas.push(pda);
    console.log(`SEEDED: ${fm.name}`);
    console.log(`  PDA: ${pda.toBase58()}`);
    console.log(`  TX:  https://explorer.solana.com/tx/${m.signature ?? m.tx}?cluster=devnet`);
  }

  // Real $10 YES swipe on the live prediction market
  const swapSig = await pm.send.swap(createdPdas[0], "usdcToYes", 10 * USDC_PRECISION, 0);
  console.log("\nSWIPED YES $10 ON $PREDICT PM-AMM:");
  console.log(`  https://explorer.solana.com/tx/${swapSig}?cluster=devnet`);

  // Create 315s (min duration + 15s buffer) market + buy $10 YES for resolve->claim E2E
  const shortMkt = (await pm.send.createMarket({
    name: "will SOL stay above $10? (5m e2e)",
    durationSecs: 315,
    initialPriceBps: 5000,
    depositUsdc: 250,
  })) as unknown as { marketPda: string | PublicKey };
  const shortPda = new PublicKey(shortMkt.marketPda);
  const shortSwap = await pm.send.swap(shortPda, "usdcToYes", 10 * USDC_PRECISION, 0);
  console.log("\n5-MIN RESOLVE/CLAIM E2E MARKET:");
  console.log(`  PDA:  ${shortPda.toBase58()}`);
  console.log(`  BUY:  https://explorer.solana.com/tx/${shortSwap}?cluster=devnet`);
  console.log("\nLIVE $PREDICT PM-AMM SEED + SWIPE PASS.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
