import "server-only";

import { createHash } from "node:crypto";

import {
  createReadOnlyPmAmmClient,
  DEVNET_USDC_MINT,
  getMarketAuthorityPda,
  getResolverConfigPda,
  PM_AMM_PROGRAM_ID,
  PYTH_FEED_IDS,
  USDC_PRECISION,
} from "@flick/sdk";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  createMintToInstruction,
  getAssociatedTokenAddressSync,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import {
  ComputeBudgetProgram,
  Keypair,
  PublicKey,
  sendAndConfirmTransaction,
  SystemProgram,
  SYSVAR_RENT_PUBKEY,
  Transaction,
  TransactionInstruction,
} from "@solana/web3.js";

import type { MarketSymbol } from "./feed-types";
import { fetchHistoricalUsd } from "./pyth-history";
import { RESOLVER_PROGRAM } from "./resolver";
import { getConnection } from "./solana";

const TOKEN_METADATA = new PublicKey("metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s");
/** Strike rounding per asset, so a question reads cleanly and opens near 50/50. */
export const STRIKE_STEP_USD: Record<MarketSymbol, number> = { SOL: 1, BTC: 500, ETH: 25 };
/** pm-AMM rejects shorter markets (`InvalidDuration`). */
export const MIN_DURATION_SECS = 3600;
const HOUR = 3600;
/** 0.05 SOL moved by `create_pyth_market`, plus fees and the deposit. */
const MIN_CREATE_LAMPORTS = 60_000_000;

const disc = (name: string) => createHash("sha256").update(`global:${name}`).digest().subarray(0, 8);
const metadataPda = (mint: PublicKey) =>
  PublicKey.findProgramAddressSync([Buffer.from("metadata"), TOKEN_METADATA.toBuffer(), mint.toBuffer()], TOKEN_METADATA)[0];

/** Standard normal CDF (Abramowitz–Stegun 7.1.26, |error| < 1.5e-7). */
function normCdf(z: number): number {
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const erf = 1 - t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429)))) * Math.exp(-x * x);
  return z >= 0 ? 0.5 * (1 + erf) : 0.5 * (1 - erf);
}

/** Proposed terms for a new market, all from Pyth data. */
export interface MarketTerms {
  symbol: MarketSymbol;
  spotUsd: number;
  strikeUsd: number;
  /** Annualized realized volatility from the last 24 hourly Pyth prices. */
  sigma: number;
  /** Opening YES probability, `Φ(d₂)` with zero rates, clamped to 5–95%. */
  openingProb: number;
  expiryTs: number;
  question: string;
}

/** `will SOL be above $62 by monday 6pm UTC?` (minutes shown only when not on the hour). */
export function questionFor(symbol: MarketSymbol, strikeUsd: number, expiryTs: number): string {
  const end = new Date(expiryTs * 1000);
  const day = end.toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" }).toLowerCase();
  const h = end.getUTCHours();
  const m = end.getUTCMinutes();
  const hour = `${h % 12 === 0 ? 12 : h % 12}${m === 0 ? "" : `:${String(m).padStart(2, "0")}`}${h < 12 ? "am" : "pm"}`;
  return `will ${symbol} be above $${strikeUsd.toLocaleString("en-US")} by ${day} ${hour} UTC?`;
}

/**
 * Strike at spot (rounded to the asset's step unless given) and the Black-Scholes opening
 * probability from 24h realized volatility, the same method as `scripts/create-markets.ts`.
 */
export async function proposeTerms(symbol: MarketSymbol, expiryTs: number, strikeUsd?: number): Promise<MarketTerms> {
  const now = Math.floor(Date.now() / 1000);
  if (expiryTs - now < MIN_DURATION_SECS) throw new Error("expiry must be at least 1 hour away");
  const feed = PYTH_FEED_IDS[symbol];
  const lastHour = now - (now % HOUR);
  const [latest, ...hourly] = await Promise.all([
    fetchHistoricalUsd([feed], now - 5, 5),
    ...Array.from({ length: 25 }, (_, i) => fetchHistoricalUsd([feed], lastHour - (24 - i) * HOUR, 86_400)),
  ]);
  const spot = latest?.[feed];
  const px = hourly.map((h) => h?.[feed]).filter((v): v is number => v !== undefined);
  if (!spot || px.length < 10) throw new Error("Pyth history unavailable (is PYTH_API_KEY set?)");
  const r = px.slice(1).map((p, i) => Math.log(p / px[i]!));
  const mean = r.reduce((a, b) => a + b, 0) / r.length;
  const variance = r.reduce((a, b) => a + (b - mean) ** 2, 0) / (r.length - 1);
  const sigma = Math.sqrt(variance * 24 * 365);
  const step = STRIKE_STEP_USD[symbol];
  const strike = strikeUsd && strikeUsd > 0 ? strikeUsd : Math.round(spot / step) * step;
  const years = (expiryTs - now) / (365 * 86_400);
  const d2 = (Math.log(spot / strike) - (sigma * sigma * years) / 2) / (sigma * Math.sqrt(years));
  const openingProb = Math.min(0.95, Math.max(0.05, normCdf(d2)));
  return { symbol, spotUsd: spot, strikeUsd: strike, sigma, openingProb, expiryTs, question: questionFor(symbol, strike, expiryTs) };
}

/** Seeds a pm-AMM market with USDC from `payer`. */
export async function addLiquidity(payer: Keypair, market: PublicKey, usd: number): Promise<string> {
  const connection = getConnection();
  const pm = await createReadOnlyPmAmmClient(connection, PM_AMM_PROGRAM_ID, DEVNET_USDC_MINT);
  const ix = await pm.ix.depositLiquidity({ signer: payer.publicKey, market, amount: Math.round(usd * USDC_PRECISION) });
  // A first deposit on a fresh market uses ~570k CU.
  return sendAndConfirmTransaction(
    connection,
    new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }), ix),
    [payer],
    { commitment: "confirmed" }
  );
}

/**
 * Creates a trustless market through `flick_resolver::create_pyth_market` (the market's only
 * authority is a 0-byte resolver PDA; Pyth decides the outcome at expiry), then seeds it.
 * Accounts match `packages/sdk/scripts/e2e-pyth-resolver.ts`.
 */
export async function createMarket(
  payer: Keypair,
  terms: MarketTerms,
  liquidityUsd: number
): Promise<{ market: string; createSig: string; depositSig: string | null; depositError: string | null }> {
  const connection = getConnection();
  // `create_pyth_market` moves 0.05 SOL up front (about 0.028 SOL stays as account rent).
  const lamports = await connection.getBalance(payer.publicKey);
  if (lamports < MIN_CREATE_LAMPORTS) {
    throw new Error(`keeper needs at least ${MIN_CREATE_LAMPORTS / 1e9} SOL to create a market (has ${(lamports / 1e9).toFixed(4)})`);
  }
  const marketId = BigInt(Date.now());
  const idBuf = Buffer.alloc(8);
  idBuf.writeBigUInt64LE(marketId);
  const [market] = PublicKey.findProgramAddressSync([Buffer.from("market"), idBuf], PM_AMM_PROGRAM_ID);
  const [yesMint] = PublicKey.findProgramAddressSync([Buffer.from("yes_mint"), market.toBuffer()], PM_AMM_PROGRAM_ID);
  const [noMint] = PublicKey.findProgramAddressSync([Buffer.from("no_mint"), market.toBuffer()], PM_AMM_PROGRAM_ID);
  const [vault] = PublicKey.findProgramAddressSync([Buffer.from("vault"), market.toBuffer()], PM_AMM_PROGRAM_ID);
  const nameBytes = Buffer.from(terms.question, "utf8");
  const data = Buffer.alloc(8 + 8 + 8 + 4 + nameBytes.length + 2 + 32 + 8);
  let o = 0;
  o += disc("create_pyth_market").copy(data, o);
  o = data.writeBigUInt64LE(marketId, o);
  o = data.writeBigInt64LE(BigInt(terms.expiryTs), o);
  o = data.writeUInt32LE(nameBytes.length, o);
  o += nameBytes.copy(data, o);
  o = data.writeUInt16LE(Math.round(terms.openingProb * 10_000), o);
  o += Buffer.from(PYTH_FEED_IDS[terms.symbol], "hex").copy(data, o);
  data.writeBigUInt64LE(BigInt(Math.round(terms.strikeUsd * USDC_PRECISION)), o);

  const create = new TransactionInstruction({
    programId: RESOLVER_PROGRAM,
    keys: [
      { pubkey: payer.publicKey, isSigner: true, isWritable: true },
      { pubkey: getResolverConfigPda(market, RESOLVER_PROGRAM)[0], isSigner: false, isWritable: true },
      { pubkey: getMarketAuthorityPda(market, RESOLVER_PROGRAM)[0], isSigner: false, isWritable: true },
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
    data,
  });
  const createSig = await sendAndConfirmTransaction(
    connection,
    new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 }), create),
    [payer],
    { commitment: "confirmed" }
  );
  // The market exists now; a failed deposit is reported, and "add liquidity" can retry it.
  try {
    const depositSig = await addLiquidity(payer, market, liquidityUsd);
    return { market: market.toBase58(), createSig, depositSig, depositError: null };
  } catch (err) {
    return { market: market.toBase58(), createSig, depositSig: null, depositError: err instanceof Error ? err.message.slice(0, 200) : "deposit failed" };
  }
}

/** The mock-USDC mint authority from `FAUCET_AUTHORITY_SECRET_KEY`, or null. */
function mintAuthority(): Keypair | null {
  const raw = process.env.FAUCET_AUTHORITY_SECRET_KEY;
  if (!raw) return null;
  try {
    return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(raw) as number[]));
  } catch {
    return null;
  }
}

/** Mints devnet mock USDC to `to` (the keeper, to fund market liquidity). */
export async function mintUsdc(to: PublicKey, usd: number): Promise<string> {
  const authority = mintAuthority();
  if (!authority) throw new Error("FAUCET_AUTHORITY_SECRET_KEY not set");
  const ata = getAssociatedTokenAddressSync(DEVNET_USDC_MINT, to);
  return sendAndConfirmTransaction(
    getConnection(),
    new Transaction().add(
      createAssociatedTokenAccountIdempotentInstruction(authority.publicKey, ata, to, DEVNET_USDC_MINT),
      createMintToInstruction(DEVNET_USDC_MINT, ata, authority.publicKey, BigInt(Math.round(usd * USDC_PRECISION)))
    ),
    [authority],
    { commitment: "confirmed" }
  );
}
