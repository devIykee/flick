import { Buffer } from "buffer";
import { Connection, PublicKey, TransactionInstruction } from "@solana/web3.js";
import type { PmAmmClient } from "@pm-amm/sdk";

import {
  DEFAULT_FLICK_RESOLVER_PROGRAM_ID,
  DEVNET_USDC_MINT,
  PM_AMM_PROGRAM_ID,
  USDC_PRECISION,
} from "./constants.js";

/**
 * `sha256("global:resolve_with_pyth")[0..8]`, precomputed so the SDK bundles for the browser.
 * `tests/discriminators.test.ts` re-derives it.
 */
export const RESOLVE_WITH_PYTH_DISCRIMINATOR = Uint8Array.from([19, 196, 14, 12, 198, 43, 90, 118]);

/**
 * Creates a read-only `$PREDICT` pm-AMM client bound to the live devnet/mainnet program.
 *
 * @param connection - Solana RPC connection (Helius devnet recommended).
 * @param programId - pm-AMM program ID (defaults to `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`).
 * @param usdcMint - Collateral mint (defaults to devnet mock USDC).
 */
export async function createReadOnlyPmAmmClient(
  connection: Connection,
  programId: PublicKey = PM_AMM_PROGRAM_ID,
  usdcMint: PublicKey = DEVNET_USDC_MINT
): Promise<PmAmmClient> {
  const { PmAmmClient: Client } = await import("@pm-amm/sdk");
  return Client.readOnly(connection, programId, usdcMint);
}

/**
 * Derives the `ResolverConfig` PDA in `flick_resolver` for a `$PREDICT` pm-AMM market.
 *
 * @param pmAmmMarket - Target pm-AMM market PDA.
 * @param resolverProgramId - `flick_resolver` program ID.
 */
export function getResolverConfigPda(
  pmAmmMarket: PublicKey,
  resolverProgramId: PublicKey = DEFAULT_FLICK_RESOLVER_PROGRAM_ID
): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("resolver"), pmAmmMarket.toBuffer()],
    resolverProgramId
  );
}

/**
 * Builds a `$PREDICT` pm-AMM swap instruction for a prediction card swipe (`yes` or `no`).
 *
 * @param client - Initialized `PmAmmClient`.
 * @param signer - Trader wallet public key.
 * @param marketPda - Target `$PREDICT` pm-AMM market PDA.
 * @param side - `"yes"` (swipe right) or `"no"` (swipe left).
 * @param stakeUsd - Stake amount in USD (e.g. `10` -> `10_000_000` micro-USDC).
 * @param minOutputMicro - Minimum outcome tokens accepted (slippage guard, 6 decimals).
 */
export async function buildPredictionSwipeIx(
  client: PmAmmClient,
  signer: PublicKey,
  marketPda: PublicKey,
  side: "yes" | "no",
  stakeUsd: number,
  minOutputMicro: number = 0
): Promise<TransactionInstruction> {
  const amountIn = Math.round(stakeUsd * USDC_PRECISION);
  const direction = side === "yes" ? "usdcToYes" : "usdcToNo";
  return client.ix.swap({
    signer,
    market: marketPda,
    direction,
    amountIn,
    minOutput: minOutputMicro,
  });
}

/**
 * Builds a permissionless `flick_resolver::resolve_with_pyth` instruction that verifies Pyth
 * and CPIs into `$PREDICT` pm-AMM `resolve_market`.
 *
 * @param pmAmmMarket - Target `$PREDICT` pm-AMM market PDA.
 * @param pythPriceAccount - Pyth `PriceUpdateV2` account for the market's asset feed.
 * @param resolverProgramId - `flick_resolver` program ID.
 * @param pmAmmProgramId - `$PREDICT` pm-AMM program ID.
 */
export function buildResolveWithPythIx(
  pmAmmMarket: PublicKey,
  pythPriceAccount: PublicKey,
  resolverProgramId: PublicKey = DEFAULT_FLICK_RESOLVER_PROGRAM_ID,
  pmAmmProgramId: PublicKey = PM_AMM_PROGRAM_ID
): TransactionInstruction {
  const [resolverConfig] = getResolverConfigPda(pmAmmMarket, resolverProgramId);

  return new TransactionInstruction({
    programId: resolverProgramId,
    keys: [
      { pubkey: resolverConfig, isSigner: false, isWritable: true },
      { pubkey: pmAmmMarket, isSigner: false, isWritable: true },
      { pubkey: pythPriceAccount, isSigner: false, isWritable: false },
      { pubkey: pmAmmProgramId, isSigner: false, isWritable: false },
    ],
    data: Buffer.from(RESOLVE_WITH_PYTH_DISCRIMINATOR),
  });
}
