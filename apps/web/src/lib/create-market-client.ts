"use client";

import {
  createReadOnlyPmAmmClient,
  DEFAULT_FLICK_RESOLVER_PROGRAM_ID,
  DEVNET_USDC_MINT,
  getMarketAuthorityPda,
  getResolverConfigPda,
  PM_AMM_PROGRAM_ID,
  USDC_PRECISION,
} from "@flick/sdk";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  getAssociatedTokenAddressSync,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import {
  ComputeBudgetProgram,
  Connection,
  PublicKey,
  SystemProgram,
  SYSVAR_RENT_PUBKEY,
  Transaction,
  TransactionInstruction,
} from "@solana/web3.js";

import type { FlickWalletContextValue } from "@/components/WalletProvider";

import { ASSETS, type AssetSymbol } from "./assets";
import { generateCommunityMarketId } from "./community-markets";

const TOKEN_METADATA = new PublicKey("metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s");
const RESOLVER_PROGRAM = new PublicKey(
  process.env.NEXT_PUBLIC_FLICK_RESOLVER_PROGRAM_ID ?? DEFAULT_FLICK_RESOLVER_PROGRAM_ID.toBase58()
);

/** Precomputed 8-byte Anchor discriminator for `global:create_pyth_market` (no node:crypto in browser). */
const CREATE_PYTH_MARKET_DISC = new Uint8Array([26, 178, 177, 159, 77, 87, 64, 171]);

/** pm-AMM on-chain question byte limit (`[u8; 64]`). */
export const MAX_QUESTION_BYTES = 64;
/** pm-AMM minimum market duration (`InvalidDuration` below 1h). */
export const MIN_MARKET_DURATION_SECS = 3600;
/** Minimum SOL needed on hand to create a `flick_resolver` market (0.05 temporary move + rent/fees). */
export const MIN_PYTH_CREATE_SOL = 0.055;
/** Minimum SOL needed on hand to initialize a custom pm-AMM market. */
export const MIN_CUSTOM_CREATE_SOL = 0.03;

function u64leBytes(v: bigint): Uint8Array {
  const buf = new ArrayBuffer(8);
  new DataView(buf).setBigUint64(0, v, true);
  return new Uint8Array(buf);
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.startsWith("0x") ? hex.slice(2) : hex;
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function metadataPda(mint: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("metadata"), TOKEN_METADATA.toBuffer(), mint.toBuffer()],
    TOKEN_METADATA
  )[0];
}

export interface CreatedMarketResult {
  marketPda: string;
  question: string;
  createSig: string;
  depositSig: string;
}

/**
 * Mode A — Creates a trustless Pyth price-target prediction market via `flick_resolver::create_pyth_market`
 * and seeds initial liquidity on `$PREDICT` pm-AMM. Also initializes the resolver authority's `creator_usdc`
 * ATA so traders can swipe immediately without waiting for the keeper.
 *
 * Goes live on the public Flick feed automatically (un-ruggable, Pyth-settled).
 */
export async function createUserPythMarket(params: {
  connection: Connection;
  wallet: FlickWalletContextValue;
  symbol: AssetSymbol;
  question: string;
  strikeUsd: number;
  expiryTs: number;
  openingProb: number;
  liquidityUsd: number;
}): Promise<CreatedMarketResult> {
  if (!params.wallet.publicKey) throw new Error("wallet not ready");
  const payer = params.wallet.publicKey;
  const question = params.question.trim();
  const nameBytes = new TextEncoder().encode(question);
  if (nameBytes.length === 0 || nameBytes.length > MAX_QUESTION_BYTES) {
    throw new Error(`question must be 1–${MAX_QUESTION_BYTES} bytes`);
  }

  if (!Number.isFinite(params.liquidityUsd) || params.liquidityUsd < 1 || params.liquidityUsd > 10_000) {
    throw new Error("liquidity must be between $1 and $10,000");
  }
  if (!Number.isFinite(params.strikeUsd) || params.strikeUsd <= 0) {
    throw new Error("strike price must be positive");
  }
  const marketId = BigInt(Date.now());
  const idBytes = u64leBytes(marketId);
  const [market] = PublicKey.findProgramAddressSync([Buffer.from("market"), idBytes], PM_AMM_PROGRAM_ID);
  const [yesMint] = PublicKey.findProgramAddressSync([Buffer.from("yes_mint"), market.toBuffer()], PM_AMM_PROGRAM_ID);
  const [noMint] = PublicKey.findProgramAddressSync([Buffer.from("no_mint"), market.toBuffer()], PM_AMM_PROGRAM_ID);
  const [vault] = PublicKey.findProgramAddressSync([Buffer.from("vault"), market.toBuffer()], PM_AMM_PROGRAM_ID);
  const [resolverConfig] = getResolverConfigPda(market, RESOLVER_PROGRAM);
  const [marketAuthority] = getMarketAuthorityPda(market, RESOLVER_PROGRAM);

  // Borsh layout: disc(8) + market_id(u64) + end_ts(i64) + name(u32 len + utf8) + initial_price_bps(u16) + feed_id([u8;32]) + strike_1e6(u64)
  const totalLen = 8 + 8 + 8 + 4 + nameBytes.length + 2 + 32 + 8;
  const raw = new Uint8Array(totalLen);
  const dv = new DataView(raw.buffer);
  let o = 0;
  raw.set(CREATE_PYTH_MARKET_DISC, o);
  o += 8;
  dv.setBigUint64(o, marketId, true);
  o += 8;
  dv.setBigInt64(o, BigInt(Math.floor(params.expiryTs)), true);
  o += 8;
  dv.setUint32(o, nameBytes.length, true);
  o += 4;
  raw.set(nameBytes, o);
  o += nameBytes.length;
  dv.setUint16(o, Math.round(Math.min(0.95, Math.max(0.05, params.openingProb)) * 10_000), true);
  o += 2;
  raw.set(hexToBytes(ASSETS[params.symbol].feedId), o);
  o += 32;
  dv.setBigUint64(o, BigInt(Math.round(params.strikeUsd * USDC_PRECISION)), true);

  const createIx = new TransactionInstruction({
    programId: RESOLVER_PROGRAM,
    keys: [
      { pubkey: payer, isSigner: true, isWritable: true },
      { pubkey: resolverConfig, isSigner: false, isWritable: true },
      { pubkey: marketAuthority, isSigner: false, isWritable: true },
      { pubkey: market, isSigner: false, isWritable: true },
      { pubkey: DEVNET_USDC_MINT, isSigner: false, isWritable: false },
      { pubkey: yesMint, isSigner: false, isWritable: true },
      { pubkey: noMint, isSigner: false, isWritable: true },
      { pubkey: vault, isSigner: false, isWritable: true },
      { pubkey: metadataPda(yesMint), isSigner: false, isWritable: true },
      { pubkey: metadataPda(noMint), isSigner: false, isWritable: true },
      { pubkey: TOKEN_METADATA, isSigner: false, isWritable: false },
      { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      { pubkey: SYSVAR_RENT_PUBKEY, isSigner: false, isWritable: false },
      { pubkey: PM_AMM_PROGRAM_ID, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ],
    data: Buffer.from(raw),
  });

  const createSig = await params.wallet.signAndSend(
    new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 }), createIx)
  );

  // Tx 2: Initialize `creator_usdc` ATA for the keyless resolver PDA + deposit initial pm-AMM liquidity.
  const pm = await createReadOnlyPmAmmClient(params.connection, PM_AMM_PROGRAM_ID, DEVNET_USDC_MINT);
  const creatorUsdcAta = getAssociatedTokenAddressSync(DEVNET_USDC_MINT, marketAuthority, true);
  const depositIx = await pm.ix.depositLiquidity({
    signer: payer,
    market,
    amount: Math.round(params.liquidityUsd * USDC_PRECISION),
  });

  const depositSig = await params.wallet.signAndSend(
    new Transaction().add(
      ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }),
      createAssociatedTokenAccountIdempotentInstruction(payer, creatorUsdcAta, marketAuthority, DEVNET_USDC_MINT),
      depositIx
    )
  );

  return { marketPda: market.toBase58(), question, createSig, depositSig };
}

/**
 * Mode B — Creates a custom user-posed prediction market directly on `$PREDICT` pm-AMM with the
 * creator's wallet as `authority` (earning 50% of the 2% swap fee natively via `creator_usdc` and
 * resolving after `end_ts`). Uses the dedicated `5_000_000_000..5_999_999_999` ID namespace so
 * `/admin` can review eligibility before adding it to the public feed while direct share links work
 * immediately.
 */
export async function createUserCustomMarket(params: {
  connection: Connection;
  wallet: FlickWalletContextValue;
  question: string;
  expiryTs: number;
  openingProb: number;
  liquidityUsd: number;
}): Promise<CreatedMarketResult> {
  if (!params.wallet.publicKey) throw new Error("wallet not ready");
  const payer = params.wallet.publicKey;
  const question = params.question.trim();
  const nameBytes = new TextEncoder().encode(question);
  if (nameBytes.length === 0 || nameBytes.length > MAX_QUESTION_BYTES) {
    throw new Error(`question must be 1–${MAX_QUESTION_BYTES} characters`);
  }

  if (!Number.isFinite(params.liquidityUsd) || params.liquidityUsd < 1 || params.liquidityUsd > 10_000) {
    throw new Error("liquidity must be between $1 and $10,000");
  }
  const now = Math.floor(Date.now() / 1000);
  if (params.expiryTs - now < MIN_MARKET_DURATION_SECS) {
    throw new Error("duration must be at least 1 hour");
  }

  const marketId = generateCommunityMarketId();
  const idBytes = u64leBytes(marketId);
  const [market] = PublicKey.findProgramAddressSync([Buffer.from("market"), idBytes], PM_AMM_PROGRAM_ID);

  const pm = await createReadOnlyPmAmmClient(params.connection, PM_AMM_PROGRAM_ID, DEVNET_USDC_MINT);
  const initIx = await pm.ix.initializeMarket({
    authority: payer,
    marketId,
    endTs: Math.floor(params.expiryTs),
    name: question,
    initialPriceBps: Math.round(Math.min(0.95, Math.max(0.05, params.openingProb)) * 10_000),
  });

  const createSig = await params.wallet.signAndSend(
    new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 }), initIx)
  );

  // Tx 2: Ensure creator's USDC ATA exists (receives 1% creator swap fees) + deposit initial liquidity.
  const creatorUsdcAta = getAssociatedTokenAddressSync(DEVNET_USDC_MINT, payer);
  const depositIx = await pm.ix.depositLiquidity({
    signer: payer,
    market,
    amount: Math.round(params.liquidityUsd * USDC_PRECISION),
  });

  const depositSig = await params.wallet.signAndSend(
    new Transaction().add(
      ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }),
      createAssociatedTokenAccountIdempotentInstruction(payer, creatorUsdcAta, payer, DEVNET_USDC_MINT),
      depositIx
    )
  );

  return { marketPda: market.toBase58(), question, createSig, depositSig };
}

/** Lets a custom market's creator (`market.authority`) settle their expired market on `$PREDICT` pm-AMM. */
export async function resolveCreatorMarket(params: {
  connection: Connection;
  wallet: FlickWalletContextValue;
  marketPda: string;
  side: "yes" | "no";
}): Promise<string> {
  if (!params.wallet.publicKey) throw new Error("wallet not ready");
  const pm = await createReadOnlyPmAmmClient(params.connection, PM_AMM_PROGRAM_ID, DEVNET_USDC_MINT);
  const ix = await pm.ix.resolveMarket({
    signer: params.wallet.publicKey,
    market: new PublicKey(params.marketPda),
    side: params.side,
  });
  return params.wallet.signAndSend(new Transaction().add(ix));
}
