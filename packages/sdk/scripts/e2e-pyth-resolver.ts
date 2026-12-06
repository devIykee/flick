/**
 * Proves trustless Pyth-governed `$PREDICT` pm-AMM market creation LIVE on Solana devnet:
 * Calls `flick_resolver::create_pyth_market`, which CPIs into `$PREDICT` pm-AMM `initialize_market`
 * signed by a 0-byte `market_authority` PDA (NO human holds resolution authority!), refunds excess
 * rent, initializes `ResolverConfig`, and verifies on-chain `market.authority == market_authority`.
 *
 * Run: `pnpm --filter @flick/sdk exec tsx scripts/e2e-pyth-resolver.ts`
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import {
  ComputeBudgetProgram,
  Connection,
  Keypair,
  PublicKey,
  SYSVAR_RENT_PUBKEY,
  SystemProgram,
  Transaction,
  TransactionInstruction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import { TOKEN_PROGRAM_ID } from "@solana/spl-token";
import {
  DEFAULT_FLICK_RESOLVER_PROGRAM_ID,
  DEVNET_USDC_MINT,
  PM_AMM_PROGRAM_ID,
  PYTH_FEED_IDS,
  USDC_PRECISION,
  getMarketAuthorityPda,
  getResolverConfigPda,
} from "../src/index.js";

const TOKEN_METADATA_PROGRAM_ID = new PublicKey(
  "metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s"
);

function disc(name: string): Buffer {
  return createHash("sha256").update(`global:${name}`).digest().subarray(0, 8);
}

function metadataPda(mint: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("metadata"), TOKEN_METADATA_PROGRAM_ID.toBuffer(), mint.toBuffer()],
    TOKEN_METADATA_PROGRAM_ID
  )[0];
}

async function main() {
  const rpcUrl = process.env.NEXT_PUBLIC_SOLANA_RPC_URL || "https://api.devnet.solana.com";
  const connection = new Connection(rpcUrl, "confirmed");
  const payer = Keypair.fromSecretKey(
    Uint8Array.from(JSON.parse(fs.readFileSync(path.join(os.homedir(), ".config/solana/id.json"), "utf8")))
  );

  const marketId = BigInt(Date.now());
  const idBuf = Buffer.alloc(8);
  idBuf.writeBigUInt64LE(marketId, 0);

  const [pmAmmMarket] = PublicKey.findProgramAddressSync(
    [Buffer.from("market"), idBuf],
    PM_AMM_PROGRAM_ID
  );
  const [yesMint] = PublicKey.findProgramAddressSync(
    [Buffer.from("yes_mint"), pmAmmMarket.toBuffer()],
    PM_AMM_PROGRAM_ID
  );
  const [noMint] = PublicKey.findProgramAddressSync(
    [Buffer.from("no_mint"), pmAmmMarket.toBuffer()],
    PM_AMM_PROGRAM_ID
  );
  const [vault] = PublicKey.findProgramAddressSync(
    [Buffer.from("vault"), pmAmmMarket.toBuffer()],
    PM_AMM_PROGRAM_ID
  );
  const [resolverConfig] = getResolverConfigPda(pmAmmMarket, DEFAULT_FLICK_RESOLVER_PROGRAM_ID);
  const [marketAuthority] = getMarketAuthorityPda(pmAmmMarket, DEFAULT_FLICK_RESOLVER_PROGRAM_ID);

  const endTs = BigInt(Math.floor(Date.now() / 1000) + 330);
  const name = "will SOL be above $50? (pyth-governed)";
  const nameBytes = Buffer.from(name, "utf8");
  const initialPriceBps = 5000;
  const strikePrice = 50n * BigInt(USDC_PRECISION);

  const data = Buffer.alloc(8 + 8 + 8 + 4 + nameBytes.length + 2 + 32 + 8);
  let o = 0;
  disc("create_pyth_market").copy(data, o); o += 8;
  data.writeBigUInt64LE(marketId, o); o += 8;
  data.writeBigInt64LE(endTs, o); o += 8;
  data.writeUInt32LE(nameBytes.length, o); o += 4;
  nameBytes.copy(data, o); o += nameBytes.length;
  data.writeUInt16LE(initialPriceBps, o); o += 2;
  Buffer.from(PYTH_FEED_IDS.SOL, "hex").copy(data, o); o += 32;
  data.writeBigUInt64LE(strikePrice, o);

  const ix = new TransactionInstruction({
    programId: DEFAULT_FLICK_RESOLVER_PROGRAM_ID,
    keys: [
      { pubkey: payer.publicKey, isSigner: true, isWritable: true },
      { pubkey: resolverConfig, isSigner: false, isWritable: true },
      { pubkey: marketAuthority, isSigner: false, isWritable: true },
      { pubkey: pmAmmMarket, isSigner: false, isWritable: true },
      { pubkey: DEVNET_USDC_MINT, isSigner: false, isWritable: false },
      { pubkey: yesMint, isSigner: false, isWritable: true },
      { pubkey: noMint, isSigner: false, isWritable: true },
      { pubkey: vault, isSigner: false, isWritable: true },
      { pubkey: metadataPda(yesMint), isSigner: false, isWritable: true },
      { pubkey: metadataPda(noMint), isSigner: false, isWritable: true },
      { pubkey: TOKEN_METADATA_PROGRAM_ID, isSigner: false, isWritable: false },
      { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      { pubkey: SYSVAR_RENT_PUBKEY, isSigner: false, isWritable: false },
      { pubkey: PM_AMM_PROGRAM_ID, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ],
    data,
  });

  const tx = new Transaction().add(
    ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 }),
    ix
  );

  const sig = await sendAndConfirmTransaction(connection, tx, [payer]);
  console.log("TRUSTLESS PYTH-GOVERNED $PREDICT PM-AMM MARKET CREATED:");
  console.log("  Market PDA:      ", pmAmmMarket.toBase58());
  console.log("  Market Authority:", marketAuthority.toBase58(), "(0-byte PDA, zero human key!)");
  console.log("  ResolverConfig:  ", resolverConfig.toBase58());
  console.log(`  TX: https://explorer.solana.com/tx/${sig}?cluster=devnet`);

  // Verify on-chain that pm-AMM Market.authority (bytes 8..40) == marketAuthority PDA
  const mktInfo = await connection.getAccountInfo(pmAmmMarket);
  if (!mktInfo) throw new Error("pm-AMM market account missing");
  const storedAuth = new PublicKey(mktInfo.data.subarray(8, 40));
  if (!storedAuth.equals(marketAuthority)) {
    throw new Error(`Authority mismatch: ${storedAuth.toBase58()} != ${marketAuthority.toBase58()}`);
  }
  console.log("ON-CHAIN PROOF PASSED: pm_amm.Market.authority === flick_resolver market_authority PDA.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
