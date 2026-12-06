/**
 * Seeds `flick_perps` on Solana devnet:
 * 1. Creates a 6-decimal devnet mock USDC mint (mint authority = deployer).
 * 2. Initializes `Pool` PDA (`fee_bps = 10`) and deposits 500,000 mock USDC.
 * 3. Creates SOL (0), BTC (1), and ETH (2) perp markets with real Pyth feed IDs.
 *
 * Run: `npx tsx packages/sdk/scripts/seed-devnet.ts`
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import {
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import {
  TOKEN_PROGRAM_ID,
  createMint,
  getOrCreateAssociatedTokenAccount,
  mintTo,
} from "@solana/spl-token";
import {
  DEFAULT_FLICK_PERPS_PROGRAM_ID,
  PYTH_FEED_IDS,
  USDC_PRECISION,
  getMarketPda,
  getPoolPda,
  getVaultPda,
} from "../src/index.js";

function disc(name: string): Buffer {
  return createHash("sha256").update(`global:${name}`).digest().subarray(0, 8);
}

async function main() {
  const rpcUrl = process.env.NEXT_PUBLIC_SOLANA_RPC_URL || "https://api.devnet.solana.com";
  const connection = new Connection(rpcUrl, "confirmed");
  const keypairPath = path.join(os.homedir(), ".config/solana/id.json");
  const deployer = Keypair.fromSecretKey(
    Uint8Array.from(JSON.parse(fs.readFileSync(keypairPath, "utf8")))
  );
  const programId = DEFAULT_FLICK_PERPS_PROGRAM_ID;

  console.log("Deployer:", deployer.publicKey.toBase58());
  console.log("flick_perps:", programId.toBase58());

  const [pool] = getPoolPda(programId);
  const [vault] = getVaultPda(programId);

  let usdcMint: PublicKey;
  const existingPool = await connection.getAccountInfo(pool);
  if (existingPool) {
    // Pool layout: 8 disc + 32 authority + 32 collateral_mint
    usdcMint = new PublicKey(existingPool.data.subarray(40, 72));
    console.log("Pool already initialized. USDC mint:", usdcMint.toBase58());
  } else {
    usdcMint = await createMint(connection, deployer, deployer.publicKey, null, 6);
    console.log("Created devnet mock USDC mint:", usdcMint.toBase58());

    // initialize_pool(fee_bps = 10)
    const initData = Buffer.alloc(10);
    disc("initialize_pool").copy(initData, 0);
    initData.writeUInt16LE(10, 8);

    const initIx = new TransactionInstruction({
      programId,
      keys: [
        { pubkey: deployer.publicKey, isSigner: true, isWritable: true },
        { pubkey: usdcMint, isSigner: false, isWritable: false },
        { pubkey: pool, isSigner: false, isWritable: true },
        { pubkey: vault, isSigner: false, isWritable: true },
        { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      ],
      data: initData,
    });
    const initSig = await sendAndConfirmTransaction(connection, new Transaction().add(initIx), [deployer]);
    console.log("initialize_pool tx:", initSig);

    // Mint 1,000,000 mock USDC to deployer and deposit 500,000 into shared pool
    const deployerAta = await getOrCreateAssociatedTokenAccount(
      connection,
      deployer,
      usdcMint,
      deployer.publicKey
    );
    await mintTo(connection, deployer, usdcMint, deployerAta.address, deployer, 1_000_000n * BigInt(USDC_PRECISION));

    const depData = Buffer.alloc(16);
    disc("deposit_pool").copy(depData, 0);
    depData.writeBigUInt64LE(500_000n * BigInt(USDC_PRECISION), 8);

    const depIx = new TransactionInstruction({
      programId,
      keys: [
        { pubkey: deployer.publicKey, isSigner: true, isWritable: true },
        { pubkey: pool, isSigner: false, isWritable: true },
        { pubkey: vault, isSigner: false, isWritable: true },
        { pubkey: deployerAta.address, isSigner: false, isWritable: true },
        { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      ],
      data: depData,
    });
    const depSig = await sendAndConfirmTransaction(connection, new Transaction().add(depIx), [deployer]);
    console.log("deposit_pool (500k USDC) tx:", depSig);
  }

  const markets: Array<{ id: number; symbol: string; feedHex: string }> = [
    { id: 0, symbol: "SOL", feedHex: PYTH_FEED_IDS.SOL },
    { id: 1, symbol: "BTC", feedHex: PYTH_FEED_IDS.BTC },
    { id: 2, symbol: "ETH", feedHex: PYTH_FEED_IDS.ETH },
  ];

  for (const m of markets) {
    const [marketPda] = getMarketPda(m.id, programId);
    const exists = await connection.getAccountInfo(marketPda);
    if (exists) {
      console.log(`Market ${m.symbol} (${m.id}) already exists:`, marketPda.toBase58());
      continue;
    }

    const symBytes = Buffer.from(m.symbol, "utf8");
    // Args: market_id(u16) + symbol(4+len) + pyth_feed_id(32) + max_oi_bps(u16) + mm_bps(u16) + liq_reward_bps(u16) + kappa(u64) + skew_scale(u64)
    const data = Buffer.alloc(8 + 2 + 4 + symBytes.length + 32 + 2 + 2 + 2 + 8 + 8);
    let o = 0;
    disc("create_market").copy(data, o); o += 8;
    data.writeUInt16LE(m.id, o); o += 2;
    data.writeUInt32LE(symBytes.length, o); o += 4;
    symBytes.copy(data, o); o += symBytes.length;
    Buffer.from(m.feedHex, "hex").copy(data, o); o += 32;
    data.writeUInt16LE(5_000, o); o += 2; // 50% of TVL max OI per side
    data.writeUInt16LE(500, o); o += 2;   // 5% maintenance margin
    data.writeUInt16LE(50, o); o += 2;    // 0.5% liquidator reward
    data.writeBigUInt64LE(125n, o); o += 8; // kappa = 125 bps/hr
    data.writeBigUInt64LE(1_000_000n * BigInt(USDC_PRECISION), o); // $1M skew scale

    const ix = new TransactionInstruction({
      programId,
      keys: [
        { pubkey: deployer.publicKey, isSigner: true, isWritable: true },
        { pubkey: pool, isSigner: false, isWritable: false },
        { pubkey: marketPda, isSigner: false, isWritable: true },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      ],
      data,
    });
    const sig = await sendAndConfirmTransaction(connection, new Transaction().add(ix), [deployer]);
    console.log(`create_market ${m.symbol} (${marketPda.toBase58()}) tx:`, sig);
  }

  console.log("\n=== SEED COMPLETE ===");
  console.log("FLICK_PERPS_USDC_MINT=", usdcMint.toBase58());
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
