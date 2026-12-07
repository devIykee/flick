/**
 * Creates Flick prediction markets through `flick_resolver::create_pyth_market` (trustless:
 * resolution authority is a 0-byte PDA, the outcome is decided by Pyth at expiry) and seeds
 * each with liquidity.
 *
 * Every number comes from data, not hand-picking:
 * - strike: the live Pyth price rounded to the asset's step, so questions start near 50/50;
 * - opening probability: P(S_T >= K) under a lognormal with the asset's realized volatility over
 *   the last 24 h of hourly Pyth prices: `Φ((ln(S/K) − σ²T/2) / (σ√T))`.
 *
 * Usage (payer needs ~0.03 SOL and the liquidity in mock USDC per market):
 *   PYTH_API_KEY=... KEEPER_KEYPAIR=path.json LIQUIDITY_USD=100 \
 *   pnpm --filter @flick/program-tests exec tsx scripts/create-markets.ts \
 *     SOL:2026-12-11T16:00:00Z BTC:2026-12-11T16:00:00Z ETH:2026-12-11T16:00:00Z SOL:2026-12-07T18:00:00Z
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";

import { TOKEN_PROGRAM_ID } from "@solana/spl-token";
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

import {
  DEFAULT_FLICK_RESOLVER_PROGRAM_ID,
  DEVNET_USDC_MINT,
  PM_AMM_PROGRAM_ID,
  PYTH_FEED_IDS,
  PYTH_HERMES_URL,
  USDC_PRECISION,
  getMarketAuthorityPda,
  getResolverConfigPda,
} from "@flick/sdk";

const require = createRequire(import.meta.url);
// @pm-amm/sdk's ESM build cannot load under @anchor-lang/core 0.31; its CJS build can.
const { PmAmmClient } = require("@pm-amm/sdk") as typeof import("@pm-amm/sdk");

const TOKEN_METADATA = new PublicKey("metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s");
const STEP_USD = { SOL: 1, BTC: 500, ETH: 25 } as const;
type Sym = keyof typeof STEP_USD;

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

async function hermesUsd(feed: string, apiKey: string, at?: number): Promise<number> {
  const path = at === undefined ? "latest" : String(at);
  const res = await fetch(`${PYTH_HERMES_URL}/v2/updates/price/${path}?ids[]=${feed}&parsed=true&encoding=hex`, {
    headers: { Authorization: `Bearer ${apiKey}` },
  });
  if (!res.ok) throw new Error(`Hermes ${res.status}`);
  const body = (await res.json()) as { parsed: { price: { price: string; expo: number } }[] };
  const p = body.parsed[0]!.price;
  return Number(p.price) * 10 ** p.expo;
}

/** Annualized realized volatility from 24 hourly Pyth prices. */
async function realizedVol(feed: string, apiKey: string): Promise<number> {
  const now = Math.floor(Date.now() / 1000);
  const hour = now - (now % 3600);
  const px = await Promise.all(Array.from({ length: 25 }, (_, i) => hermesUsd(feed, apiKey, hour - (24 - i) * 3600)));
  const r = px.slice(1).map((p, i) => Math.log(p / px[i]!));
  const mean = r.reduce((a, b) => a + b, 0) / r.length;
  const variance = r.reduce((a, b) => a + (b - mean) ** 2, 0) / (r.length - 1);
  return Math.sqrt(variance * 24 * 365);
}

function question(sym: Sym, strike: number, end: Date): string {
  const day = end.toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" }).toLowerCase();
  const h = end.getUTCHours();
  const m = end.getUTCMinutes();
  const hour = `${h % 12 === 0 ? 12 : h % 12}${m === 0 ? "" : `:${String(m).padStart(2, "0")}`}${h < 12 ? "am" : "pm"}`;
  return `will ${sym} be above $${strike.toLocaleString("en-US")} by ${day} ${hour} UTC?`;
}

async function main() {
  const apiKey = process.env.PYTH_API_KEY;
  if (!apiKey) throw new Error("PYTH_API_KEY is required");
  const specs = process.argv.slice(2).map((arg) => {
    const i = arg.indexOf(":");
    const sym = arg.slice(0, i) as Sym;
    const end = new Date(arg.slice(i + 1));
    if (!(sym in STEP_USD) || Number.isNaN(end.getTime())) throw new Error(`bad spec ${arg}; use SYM:ISO-time`);
    return { sym, end };
  });
  if (specs.length === 0) throw new Error("pass at least one SYM:ISO-time");
  const liquidityUsd = Number(process.env.LIQUIDITY_USD ?? "100");
  const connection = new Connection(process.env.NEXT_PUBLIC_SOLANA_RPC_URL ?? "https://api.devnet.solana.com", "confirmed");
  const keyPath = (process.env.KEEPER_KEYPAIR ?? "~/.config/solana/id.json").replace(/^~/, homedir());
  const payer = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(keyPath, "utf8")) as number[]));
  const pm = PmAmmClient.readOnly(connection, PM_AMM_PROGRAM_ID, DEVNET_USDC_MINT);

  for (const { sym, end } of specs) {
    const feed = PYTH_FEED_IDS[sym];
    const [spot, sigma] = await Promise.all([hermesUsd(feed, apiKey), realizedVol(feed, apiKey)]);
    const strike = Math.round(spot / STEP_USD[sym]) * STEP_USD[sym];
    const endTs = Math.floor(end.getTime() / 1000);
    const years = (endTs - Date.now() / 1000) / (365 * 86_400);
    if (years <= 0) throw new Error(`${sym} expiry ${end.toISOString()} is in the past`);
    const d2 = (Math.log(spot / strike) - (sigma * sigma * years) / 2) / (sigma * Math.sqrt(years));
    const bps = Math.min(9_500, Math.max(500, Math.round(normCdf(d2) * 10_000)));
    const name = question(sym, strike, end);

    const marketId = BigInt(Date.now());
    const idBuf = Buffer.alloc(8);
    idBuf.writeBigUInt64LE(marketId);
    const [market] = PublicKey.findProgramAddressSync([Buffer.from("market"), idBuf], PM_AMM_PROGRAM_ID);
    const [yesMint] = PublicKey.findProgramAddressSync([Buffer.from("yes_mint"), market.toBuffer()], PM_AMM_PROGRAM_ID);
    const [noMint] = PublicKey.findProgramAddressSync([Buffer.from("no_mint"), market.toBuffer()], PM_AMM_PROGRAM_ID);
    const [vault] = PublicKey.findProgramAddressSync([Buffer.from("vault"), market.toBuffer()], PM_AMM_PROGRAM_ID);
    const nameBytes = Buffer.from(name, "utf8");
    const data = Buffer.alloc(8 + 8 + 8 + 4 + nameBytes.length + 2 + 32 + 8);
    let o = 0;
    o += disc("create_pyth_market").copy(data, o);
    o = data.writeBigUInt64LE(marketId, o);
    o = data.writeBigInt64LE(BigInt(endTs), o);
    o = data.writeUInt32LE(nameBytes.length, o);
    o += nameBytes.copy(data, o);
    o = data.writeUInt16LE(bps, o);
    o += Buffer.from(feed, "hex").copy(data, o);
    data.writeBigUInt64LE(BigInt(Math.round(strike * USDC_PRECISION)), o);

    const create = new TransactionInstruction({
      programId: DEFAULT_FLICK_RESOLVER_PROGRAM_ID,
      keys: [
        { pubkey: payer.publicKey, isSigner: true, isWritable: true },
        { pubkey: getResolverConfigPda(market, DEFAULT_FLICK_RESOLVER_PROGRAM_ID)[0], isSigner: false, isWritable: true },
        { pubkey: getMarketAuthorityPda(market, DEFAULT_FLICK_RESOLVER_PROGRAM_ID)[0], isSigner: false, isWritable: true },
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
    const deposit = await pm.ix.depositLiquidity({
      signer: payer.publicKey,
      market,
      amount: Math.round(liquidityUsd * USDC_PRECISION),
    });
    const depositSig = await sendAndConfirmTransaction(
      connection,
      new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }), deposit),
      [payer],
      { commitment: "confirmed" }
    );
    console.log(
      JSON.stringify({
        market: market.toBase58(),
        name,
        spot: Number(spot.toFixed(2)),
        strike,
        sigma: Number(sigma.toFixed(3)),
        openingProb: bps / 10_000,
        endTs,
        createSig,
        depositSig,
      })
    );
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
