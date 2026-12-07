import "server-only";

import { createHash } from "node:crypto";

import { DEFAULT_FLICK_PERPS_PROGRAM_ID, USDC_PRECISION, getMarketPda } from "@flick/sdk";
import { type ParsedTransactionWithMeta, PublicKey } from "@solana/web3.js";
import bs58 from "bs58";

import { getConnection } from "./solana";

/** One open position on a perp market, read from its `Position` account. */
export interface Holder {
  owner: string;
  isLong: boolean;
  collateralUsd: number;
  sizeUsd: number;
  leverage: number;
  entryUsd: number;
}

/** One recent transaction that touched a perp market. */
export interface MarketTrade {
  signature: string;
  /** Unix seconds; null when the cluster has no block time yet. */
  time: number | null;
  /** The fee payer: the trader for opens and closes, the keeper for TP/SL and liquidations. */
  trader: string;
  action: "opened" | "closed" | "partly closed" | "tp/sl closed" | "liquidated" | "set tp/sl";
  /** Opens only, from the instruction data. */
  isLong: boolean | null;
  sizeUsd: number | null;
  leverage: number | null;
}

const anchorDisc = (name: string) => createHash("sha256").update(name).digest().subarray(0, 8);
const POSITION_DISC = bs58.encode(anchorDisc("account:Position"));
const OPEN_IX = anchorDisc("global:open_position");
const ACTIONS: Record<string, MarketTrade["action"]> = {
  OpenPosition: "opened",
  ClosePosition: "closed",
  DecreasePosition: "partly closed",
  ExecuteTrigger: "tp/sl closed",
  Liquidate: "liquidated",
  SetTriggers: "set tp/sl",
};
const TRADE_LIMIT = 20;

/**
 * Every open position on perp market `marketId`, largest first. `Position` layout: 8 discriminator,
 * 32 owner, 32 market, 1 is_long, 8 collateral, 8 size notional, 1 leverage, 8 entry price (1e6).
 */
export async function marketHolders(marketId: number): Promise<Holder[]> {
  const [market] = getMarketPda(marketId, DEFAULT_FLICK_PERPS_PROGRAM_ID);
  const accounts = await getConnection().getProgramAccounts(DEFAULT_FLICK_PERPS_PROGRAM_ID, {
    filters: [{ memcmp: { offset: 0, bytes: POSITION_DISC } }, { memcmp: { offset: 40, bytes: market.toBase58() } }],
  });
  return accounts
    .filter(({ account }) => account.data.length >= 98)
    .map(({ account: { data: d } }) => ({
      owner: new PublicKey(d.subarray(8, 40)).toBase58(),
      isLong: d[72] === 1,
      collateralUsd: Number(d.readBigUInt64LE(73)) / USDC_PRECISION,
      sizeUsd: Number(d.readBigUInt64LE(81)) / USDC_PRECISION,
      leverage: d[89] ?? 0,
      entryUsd: Number(d.readBigUInt64LE(90)) / USDC_PRECISION,
    }))
    .filter((h) => h.sizeUsd > 0)
    .sort((a, b) => b.sizeUsd - a.sizeUsd);
}

function decodeOpen(tx: ParsedTransactionWithMeta): Pick<MarketTrade, "isLong" | "sizeUsd" | "leverage"> {
  for (const ix of tx.transaction.message.instructions) {
    if (!("data" in ix) || !ix.programId.equals(DEFAULT_FLICK_PERPS_PROGRAM_ID)) continue;
    const d = Buffer.from(bs58.decode(ix.data));
    // open_position(is_long: bool, collateral: u64, leverage: u8)
    if (d.length >= 18 && d.subarray(0, 8).equals(OPEN_IX)) {
      const leverage = d[17] ?? 0;
      return { isLong: d[8] === 1, sizeUsd: (Number(d.readBigUInt64LE(9)) / USDC_PRECISION) * leverage, leverage };
    }
  }
  return { isLong: null, sizeUsd: null, leverage: null };
}

/** Decoded trades by signature. A confirmed transaction never changes, so each is read once. */
const decoded = new Map<string, MarketTrade | null>();
/** New transactions read per call; the public RPC rate-limits batches, so they go one at a time. */
const MAX_NEW_READS = 8;

function decodeTrade(signature: string, time: number | null, tx: ParsedTransactionWithMeta): MarketTrade | null {
  const name = (tx.meta?.logMessages ?? []).map((l) => /Instruction: (\w+)/.exec(l)?.[1]).find((n) => n && ACTIONS[n]);
  const action = name ? ACTIONS[name] : undefined;
  if (!action) return null;
  return {
    signature,
    time,
    trader: tx.transaction.message.accountKeys[0]?.pubkey.toBase58() ?? "",
    action,
    ...(action === "opened" ? decodeOpen(tx) : { isLong: null, sizeUsd: null, leverage: null }),
  };
}

/**
 * The last 20 successful flick_perps transactions on perp market `marketId`, newest first, named
 * from the program's `Instruction:` logs. Transactions the program logs nothing known for (price
 * pushes, risk updates) are left out. Each transaction is decoded once and cached; a call reads
 * at most 8 it has not seen, so the list fills in over a few refreshes on a rate-limited RPC.
 */
export async function marketTrades(marketId: number): Promise<MarketTrade[]> {
  const connection = getConnection();
  const [market] = getMarketPda(marketId, DEFAULT_FLICK_PERPS_PROGRAM_ID);
  const sigs = (await connection.getSignaturesForAddress(market, { limit: TRADE_LIMIT })).filter((s) => s.err === null);
  let reads = 0;
  for (const s of sigs) {
    if (decoded.has(s.signature) || reads >= MAX_NEW_READS) continue;
    reads++;
    const tx = await connection
      .getParsedTransaction(s.signature, { maxSupportedTransactionVersion: 0, commitment: "confirmed" })
      .catch(() => undefined);
    if (tx === undefined) break; // rate-limited: try the rest next time
    if (tx) decoded.set(s.signature, decodeTrade(s.signature, s.blockTime ?? null, tx));
  }
  return sigs.map((s) => decoded.get(s.signature)).filter((t): t is MarketTrade => Boolean(t));
}
