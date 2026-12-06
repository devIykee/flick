import { Buffer } from "buffer";
import {
  PublicKey,
  SystemProgram,
  TransactionInstruction,
} from "@solana/web3.js";
import { TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync } from "@solana/spl-token";

import {
  DEFAULT_FLICK_PERPS_PROGRAM_ID,
  DEVNET_USDC_MINT,
  USDC_PRECISION,
} from "./constants.js";

/**
 * Anchor instruction discriminators, `sha256("global:<name>")[0..8]`, precomputed so the SDK
 * needs no Node `crypto` and bundles for the browser. `tests/discriminators.test.ts` re-derives them.
 */
export const PERPS_IX_DISCRIMINATORS = {
  open_position: Uint8Array.from([135, 128, 47, 77, 15, 152, 240, 49]),
  close_position: Uint8Array.from([123, 134, 81, 0, 49, 68, 98, 98]),
  liquidate: Uint8Array.from([223, 179, 226, 125, 48, 46, 39, 74]),
} as const;

/**
 * Derives the global `Pool` PDA for `flick_perps`.
 *
 * @param programId - `flick_perps` program ID.
 */
export function getPoolPda(
  programId: PublicKey = DEFAULT_FLICK_PERPS_PROGRAM_ID
): [PublicKey, number] {
  return PublicKey.findProgramAddressSync([Buffer.from("pool")], programId);
}

/**
 * Derives the global pool USDC `Vault` PDA for `flick_perps`.
 *
 * @param programId - `flick_perps` program ID.
 */
export function getVaultPda(
  programId: PublicKey = DEFAULT_FLICK_PERPS_PROGRAM_ID
): [PublicKey, number] {
  return PublicKey.findProgramAddressSync([Buffer.from("vault")], programId);
}

/**
 * Derives a `Market` PDA by numeric `marketId`.
 *
 * @param marketId - Numeric market ID (e.g. 0 = SOL, 1 = BTC, 2 = ETH).
 * @param programId - `flick_perps` program ID.
 */
export function getMarketPda(
  marketId: number,
  programId: PublicKey = DEFAULT_FLICK_PERPS_PROGRAM_ID
): [PublicKey, number] {
  const idBuf = Buffer.alloc(2);
  idBuf.writeUInt16LE(marketId, 0);
  return PublicKey.findProgramAddressSync(
    [Buffer.from("market"), idBuf],
    programId
  );
}

/**
 * Derives a trader's `Position` PDA for a given `market` and `trader`.
 *
 * @param market - Market PDA.
 * @param trader - Trader wallet public key.
 * @param programId - `flick_perps` program ID.
 */
export function getPositionPda(
  market: PublicKey,
  trader: PublicKey,
  programId: PublicKey = DEFAULT_FLICK_PERPS_PROGRAM_ID
): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("position"), market.toBuffer(), trader.toBuffer()],
    programId
  );
}

/** Parameters for building a `flick_perps::open_position` instruction. */
export interface OpenPositionParams {
  trader: PublicKey;
  marketId: number;
  isLong: boolean;
  /** Collateral in USD (e.g. 10 -> 10_000_000 micro-USDC). */
  collateralUsd: number;
  /** Leverage multiplier (1..=10). */
  leverage: number;
  /** Pyth `PriceUpdateV2` account for this market's feed. */
  pythPriceAccount: PublicKey;
  collateralMint?: PublicKey;
  programId?: PublicKey;
}

/**
 * Builds a `flick_perps::open_position` `TransactionInstruction` for a perp card swipe.
 *
 * @param params - Trade parameters and accounts.
 */
export function buildOpenPositionIx(params: OpenPositionParams): TransactionInstruction {
  const programId = params.programId ?? DEFAULT_FLICK_PERPS_PROGRAM_ID;
  const mint = params.collateralMint ?? DEVNET_USDC_MINT;

  const [pool] = getPoolPda(programId);
  const [vault] = getVaultPda(programId);
  const [market] = getMarketPda(params.marketId, programId);
  const [position] = getPositionPda(market, params.trader, programId);
  const traderToken = getAssociatedTokenAddressSync(mint, params.trader);

  const collateralMicro = BigInt(Math.round(params.collateralUsd * USDC_PRECISION));
  const data = Buffer.alloc(8 + 1 + 8 + 1);
  data.set(PERPS_IX_DISCRIMINATORS.open_position, 0);
  data.writeUInt8(params.isLong ? 1 : 0, 8);
  data.writeBigUInt64LE(collateralMicro, 9);
  data.writeUInt8(params.leverage, 17);

  return new TransactionInstruction({
    programId,
    keys: [
      { pubkey: params.trader, isSigner: true, isWritable: true },
      { pubkey: pool, isSigner: false, isWritable: true },
      { pubkey: market, isSigner: false, isWritable: true },
      { pubkey: position, isSigner: false, isWritable: true },
      { pubkey: vault, isSigner: false, isWritable: true },
      { pubkey: traderToken, isSigner: false, isWritable: true },
      { pubkey: params.pythPriceAccount, isSigner: false, isWritable: false },
      { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ],
    data,
  });
}

/** Parameters for building a `flick_perps::close_position` instruction. */
export interface ClosePositionParams {
  trader: PublicKey;
  marketId: number;
  pythPriceAccount: PublicKey;
  collateralMint?: PublicKey;
  programId?: PublicKey;
}

/**
 * Builds a `flick_perps::close_position` `TransactionInstruction` for the Positions Sheet "close" button.
 *
 * @param params - Trader, market ID, and Pyth price account.
 */
export function buildClosePositionIx(params: ClosePositionParams): TransactionInstruction {
  const programId = params.programId ?? DEFAULT_FLICK_PERPS_PROGRAM_ID;
  const mint = params.collateralMint ?? DEVNET_USDC_MINT;

  const [pool] = getPoolPda(programId);
  const [vault] = getVaultPda(programId);
  const [market] = getMarketPda(params.marketId, programId);
  const [position] = getPositionPda(market, params.trader, programId);
  const traderToken = getAssociatedTokenAddressSync(mint, params.trader);

  return new TransactionInstruction({
    programId,
    keys: [
      { pubkey: params.trader, isSigner: true, isWritable: true },
      { pubkey: pool, isSigner: false, isWritable: true },
      { pubkey: market, isSigner: false, isWritable: true },
      { pubkey: position, isSigner: false, isWritable: true },
      { pubkey: vault, isSigner: false, isWritable: true },
      { pubkey: traderToken, isSigner: false, isWritable: true },
      { pubkey: params.pythPriceAccount, isSigner: false, isWritable: false },
      { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
    ],
    data: Buffer.from(PERPS_IX_DISCRIMINATORS.close_position),
  });
}

/** Parameters for building a permissionless `flick_perps::liquidate` instruction. */
export interface LiquidateParams {
  liquidator: PublicKey;
  trader: PublicKey;
  marketId: number;
  pythPriceAccount: PublicKey;
  collateralMint?: PublicKey;
  programId?: PublicKey;
}

/**
 * Builds a permissionless `flick_perps::liquidate` `TransactionInstruction`.
 *
 * @param params - Liquidator, target trader, market ID, and Pyth price account.
 */
export function buildLiquidateIx(params: LiquidateParams): TransactionInstruction {
  const programId = params.programId ?? DEFAULT_FLICK_PERPS_PROGRAM_ID;
  const mint = params.collateralMint ?? DEVNET_USDC_MINT;

  const [pool] = getPoolPda(programId);
  const [vault] = getVaultPda(programId);
  const [market] = getMarketPda(params.marketId, programId);
  const [position] = getPositionPda(market, params.trader, programId);
  const liquidatorToken = getAssociatedTokenAddressSync(mint, params.liquidator);

  return new TransactionInstruction({
    programId,
    keys: [
      { pubkey: params.liquidator, isSigner: true, isWritable: true },
      { pubkey: pool, isSigner: false, isWritable: true },
      { pubkey: market, isSigner: false, isWritable: true },
      { pubkey: position, isSigner: false, isWritable: true },
      { pubkey: vault, isSigner: false, isWritable: true },
      { pubkey: liquidatorToken, isSigner: false, isWritable: true },
      { pubkey: params.pythPriceAccount, isSigner: false, isWritable: false },
      { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
    ],
    data: Buffer.from(PERPS_IX_DISCRIMINATORS.liquidate),
  });
}
