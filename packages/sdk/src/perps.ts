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

/** Precomputed 8-byte Anchor discriminators (sha256("global:<name>")[0..8]) — zero node:crypto dep. */
const DISCRIMINATORS = {
  open_position: Buffer.from([135, 128, 47, 77, 15, 152, 240, 49]),
  close_position: Buffer.from([123, 134, 81, 0, 49, 68, 98, 98]),
  liquidate: Buffer.from([223, 179, 226, 125, 48, 46, 39, 74]),
  accrue_funding: Buffer.from([152, 118, 41, 215, 85, 208, 160, 108]),
  decrease_position: Buffer.from([57, 125, 21, 59, 200, 137, 179, 108]),
  set_triggers: Buffer.from([28, 175, 115, 134, 112, 29, 71, 250]),
  cancel_triggers: Buffer.from([200, 237, 172, 240, 254, 172, 47, 172]),
  execute_trigger: Buffer.from([158, 99, 201, 137, 192, 20, 236, 136]),
  init_insurance: Buffer.from([222, 13, 219, 154, 154, 102, 38, 25]),
  init_market_risk: Buffer.from([155, 15, 36, 69, 114, 113, 206, 96]),
  set_risk_params: Buffer.from([203, 154, 198, 239, 21, 242, 173, 235]),
} as const;

function anchorDiscriminator(name: keyof typeof DISCRIMINATORS): Buffer {
  return DISCRIMINATORS[name];
}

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

/**
 * Derives the insurance fund PDA (`["insurance"]`).
 *
 * @param programId - `flick_perps` program ID.
 */
export function getInsurancePda(
  programId: PublicKey = DEFAULT_FLICK_PERPS_PROGRAM_ID
): [PublicKey, number] {
  return PublicKey.findProgramAddressSync([Buffer.from("insurance")], programId);
}

/**
 * Derives a market's volatility-state PDA (`["risk", market]`).
 *
 * @param market - Market PDA.
 * @param programId - `flick_perps` program ID.
 */
export function getMarketRiskPda(
  market: PublicKey,
  programId: PublicKey = DEFAULT_FLICK_PERPS_PROGRAM_ID
): [PublicKey, number] {
  return PublicKey.findProgramAddressSync([Buffer.from("risk"), market.toBuffer()], programId);
}

/**
 * Derives a position's take-profit / stop-loss order PDA (`["trigger", position]`).
 *
 * @param position - Position PDA.
 * @param programId - `flick_perps` program ID.
 */
export function getTriggerOrderPda(
  position: PublicKey,
  programId: PublicKey = DEFAULT_FLICK_PERPS_PROGRAM_ID
): [PublicKey, number] {
  return PublicKey.findProgramAddressSync([Buffer.from("trigger"), position.toBuffer()], programId);
}

/**
 * Accounts appended after each trading instruction's original list. Programs before the
 * insurance / volatility upgrade ignore trailing accounts, so builders work against both.
 */
function riskAccountMetas(market: PublicKey, programId: PublicKey) {
  return [
    { pubkey: getInsurancePda(programId)[0], isSigner: false, isWritable: true },
    { pubkey: getMarketRiskPda(market, programId)[0], isSigner: false, isWritable: true },
  ];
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
  anchorDiscriminator("open_position").copy(data, 0);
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
      ...riskAccountMetas(market, programId),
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
 * Always passes the position's `TriggerOrder` PDA so a TP/SL order dies with the position.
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
      ...riskAccountMetas(market, programId),
      // The position's TriggerOrder, closed with it when one exists (a no-op otherwise).
      { pubkey: getTriggerOrderPda(position, programId)[0], isSigner: false, isWritable: true },
    ],
    data: anchorDiscriminator("close_position"),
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
      ...riskAccountMetas(market, programId),
      // The position's TriggerOrder and its owner, who gets the order's rent back.
      { pubkey: getTriggerOrderPda(position, programId)[0], isSigner: false, isWritable: true },
      { pubkey: params.trader, isSigner: false, isWritable: true },
    ],
    data: anchorDiscriminator("liquidate"),
  });
}

/** Parameters for `flick_perps::decrease_position` (partial close). */
export interface DecreasePositionParams {
  trader: PublicKey;
  marketId: number;
  /** Share to close in bps, `1..=9999` (5000 = half). Use `buildClosePositionIx` for all of it. */
  closeBps: number;
  pythPriceAccount: PublicKey;
  collateralMint?: PublicKey;
  programId?: PublicKey;
}

/**
 * Builds `flick_perps::decrease_position`: settles `closeBps / 10_000` of the position and keeps
 * the rest open at the same entry.
 */
export function buildDecreasePositionIx(params: DecreasePositionParams): TransactionInstruction {
  if (!Number.isInteger(params.closeBps) || params.closeBps < 1 || params.closeBps > 9_999) {
    throw new Error(`closeBps must be an integer in 1..9999, got ${params.closeBps}`);
  }
  const programId = params.programId ?? DEFAULT_FLICK_PERPS_PROGRAM_ID;
  const mint = params.collateralMint ?? DEVNET_USDC_MINT;
  const [pool] = getPoolPda(programId);
  const [vault] = getVaultPda(programId);
  const [market] = getMarketPda(params.marketId, programId);
  const [position] = getPositionPda(market, params.trader, programId);
  const data = Buffer.alloc(8 + 2);
  DISCRIMINATORS.decrease_position.copy(data, 0);
  data.writeUInt16LE(params.closeBps, 8);
  return new TransactionInstruction({
    programId,
    keys: [
      { pubkey: params.trader, isSigner: true, isWritable: true },
      { pubkey: pool, isSigner: false, isWritable: true },
      { pubkey: market, isSigner: false, isWritable: true },
      { pubkey: position, isSigner: false, isWritable: true },
      { pubkey: vault, isSigner: false, isWritable: true },
      { pubkey: getAssociatedTokenAddressSync(mint, params.trader), isSigner: false, isWritable: true },
      { pubkey: params.pythPriceAccount, isSigner: false, isWritable: false },
      { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      ...riskAccountMetas(market, programId),
    ],
    data,
  });
}

/** Parameters for `flick_perps::set_triggers`. Prices in USD; 0 turns that side off. */
export interface SetTriggersParams {
  owner: PublicKey;
  marketId: number;
  takeProfitUsd: number;
  stopLossUsd: number;
  programId?: PublicKey;
}

/** Builds `flick_perps::set_triggers` (creates or replaces the position's TP/SL order). */
export function buildSetTriggersIx(params: SetTriggersParams): TransactionInstruction {
  const programId = params.programId ?? DEFAULT_FLICK_PERPS_PROGRAM_ID;
  const [market] = getMarketPda(params.marketId, programId);
  const [position] = getPositionPda(market, params.owner, programId);
  const [order] = getTriggerOrderPda(position, programId);
  const data = Buffer.alloc(8 + 8 + 8);
  DISCRIMINATORS.set_triggers.copy(data, 0);
  data.writeBigUInt64LE(BigInt(Math.round(params.takeProfitUsd * USDC_PRECISION)), 8);
  data.writeBigUInt64LE(BigInt(Math.round(params.stopLossUsd * USDC_PRECISION)), 16);
  return new TransactionInstruction({
    programId,
    keys: [
      { pubkey: params.owner, isSigner: true, isWritable: true },
      { pubkey: position, isSigner: false, isWritable: false },
      { pubkey: order, isSigner: false, isWritable: true },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ],
    data,
  });
}

/** Builds `flick_perps::cancel_triggers` (removes the order and refunds its rent). */
export function buildCancelTriggersIx(params: {
  owner: PublicKey;
  marketId: number;
  programId?: PublicKey;
}): TransactionInstruction {
  const programId = params.programId ?? DEFAULT_FLICK_PERPS_PROGRAM_ID;
  const [market] = getMarketPda(params.marketId, programId);
  const [position] = getPositionPda(market, params.owner, programId);
  const [order] = getTriggerOrderPda(position, programId);
  return new TransactionInstruction({
    programId,
    keys: [
      { pubkey: params.owner, isSigner: true, isWritable: true },
      { pubkey: order, isSigner: false, isWritable: true },
    ],
    data: Buffer.from(DISCRIMINATORS.cancel_triggers),
  });
}

/** Parameters for the permissionless `flick_perps::execute_trigger`. */
export interface ExecuteTriggerParams {
  keeper: PublicKey;
  owner: PublicKey;
  marketId: number;
  pythPriceAccount: PublicKey;
  collateralMint?: PublicKey;
  programId?: PublicKey;
}

/**
 * Builds `flick_perps::execute_trigger`: closes `owner`'s position when its TP or SL has been
 * reached; the keeper earns a 0.10 USDC reward to its USDC token account.
 */
export function buildExecuteTriggerIx(params: ExecuteTriggerParams): TransactionInstruction {
  const programId = params.programId ?? DEFAULT_FLICK_PERPS_PROGRAM_ID;
  const mint = params.collateralMint ?? DEVNET_USDC_MINT;
  const [pool] = getPoolPda(programId);
  const [vault] = getVaultPda(programId);
  const [market] = getMarketPda(params.marketId, programId);
  const [position] = getPositionPda(market, params.owner, programId);
  const [order] = getTriggerOrderPda(position, programId);
  return new TransactionInstruction({
    programId,
    keys: [
      { pubkey: params.keeper, isSigner: true, isWritable: true },
      { pubkey: params.owner, isSigner: false, isWritable: true },
      { pubkey: pool, isSigner: false, isWritable: true },
      { pubkey: market, isSigner: false, isWritable: true },
      { pubkey: position, isSigner: false, isWritable: true },
      { pubkey: order, isSigner: false, isWritable: true },
      { pubkey: vault, isSigner: false, isWritable: true },
      { pubkey: getAssociatedTokenAddressSync(mint, params.owner), isSigner: false, isWritable: true },
      { pubkey: getAssociatedTokenAddressSync(mint, params.keeper), isSigner: false, isWritable: true },
      { pubkey: params.pythPriceAccount, isSigner: false, isWritable: false },
      { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      ...riskAccountMetas(market, programId),
    ],
    data: Buffer.from(DISCRIMINATORS.execute_trigger),
  });
}

/** Builds the permissionless one-time `flick_perps::init_insurance`. */
export function buildInitInsuranceIx(params: { payer: PublicKey; programId?: PublicKey }): TransactionInstruction {
  const programId = params.programId ?? DEFAULT_FLICK_PERPS_PROGRAM_ID;
  return new TransactionInstruction({
    programId,
    keys: [
      { pubkey: params.payer, isSigner: true, isWritable: true },
      { pubkey: getInsurancePda(programId)[0], isSigner: false, isWritable: true },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ],
    data: Buffer.from(DISCRIMINATORS.init_insurance),
  });
}

/** Builds the permissionless one-time `flick_perps::init_market_risk` for a market. */
export function buildInitMarketRiskIx(params: {
  payer: PublicKey;
  marketId: number;
  programId?: PublicKey;
}): TransactionInstruction {
  const programId = params.programId ?? DEFAULT_FLICK_PERPS_PROGRAM_ID;
  const [market] = getMarketPda(params.marketId, programId);
  return new TransactionInstruction({
    programId,
    keys: [
      { pubkey: params.payer, isSigner: true, isWritable: true },
      { pubkey: market, isSigner: false, isWritable: false },
      { pubkey: getMarketRiskPda(market, programId)[0], isSigner: false, isWritable: true },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ],
    data: Buffer.from(DISCRIMINATORS.init_market_risk),
  });
}

/** Parameters for the admin-only `flick_perps::set_risk_params`. */
export interface SetRiskParamsParams {
  authority: PublicKey;
  marketId: number;
  /** Variance per second at which the cap is at full base, scaled 1e18. */
  targetVarPerSec1e18: bigint;
  halfLifeSecs: number;
  minCapScaleBps: number;
  programId?: PublicKey;
}

/** Builds `flick_perps::set_risk_params` (pool authority only). */
export function buildSetRiskParamsIx(params: SetRiskParamsParams): TransactionInstruction {
  const programId = params.programId ?? DEFAULT_FLICK_PERPS_PROGRAM_ID;
  const [market] = getMarketPda(params.marketId, programId);
  const data = Buffer.alloc(8 + 16 + 4 + 2);
  DISCRIMINATORS.set_risk_params.copy(data, 0);
  const v = params.targetVarPerSec1e18;
  data.writeBigUInt64LE(v & 0xffffffffffffffffn, 8);
  data.writeBigUInt64LE(v >> 64n, 16);
  data.writeUInt32LE(params.halfLifeSecs, 24);
  data.writeUInt16LE(params.minCapScaleBps, 28);
  return new TransactionInstruction({
    programId,
    keys: [
      { pubkey: params.authority, isSigner: true, isWritable: false },
      { pubkey: getPoolPda(programId)[0], isSigner: false, isWritable: false },
      { pubkey: getMarketRiskPda(market, programId)[0], isSigner: false, isWritable: true },
    ],
    data,
  });
}
