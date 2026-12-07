import "server-only";

import { createHash } from "node:crypto";

import {
  createReadOnlyPmAmmClient,
  DEFAULT_FLICK_PERPS_PROGRAM_ID,
  DEVNET_USDC_MINT,
  getMarketPda,
  PM_AMM_PROGRAM_ID,
  USDC_PRECISION,
} from "@flick/sdk";
import { TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { type ParsedTransactionWithMeta, PublicKey } from "@solana/web3.js";
import bs58 from "bs58";

import { MEMO_PROGRAM_ID, parseTakeMemo } from "./social";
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

/** One 100% on-chain Solana Memo take, paired with the author's live verified position. */
export interface MarketTake {
  signature: string;
  time: number | null;
  author: string;
  text: string;
  /** Live on-chain skin-in-the-game badge; null if the author has since exited. */
  position: {
    side: "long" | "short" | "yes" | "no";
    label: string;
    entryUsd?: number;
  } | null;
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

/** Extracts a Flick Memo take payload from a parsed Solana transaction, if present. */
function decodeMemoTake(
  signature: string,
  time: number | null,
  tx: ParsedTransactionWithMeta,
  marketKey: string
): Omit<MarketTake, "position"> | null {
  const author = tx.transaction.message.accountKeys.find((k) => k.signer)?.pubkey.toBase58();
  if (!author) return null;
  for (const ix of tx.transaction.message.instructions) {
    if (!ix.programId.equals(MEMO_PROGRAM_ID)) continue;
    let raw: string | null = null;
    if ("parsed" in ix && typeof ix.parsed === "string") {
      raw = ix.parsed;
    } else if ("data" in ix && typeof ix.data === "string") {
      try {
        raw = Buffer.from(bs58.decode(ix.data)).toString("utf8");
      } catch {
        raw = null;
      }
    }
    if (!raw) continue;
    const text = parseTakeMemo(raw, marketKey);
    if (text) return { signature, time, author, text };
  }
  return null;
}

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
    try {
      const d = Buffer.from(bs58.decode(ix.data));
      // open_position(is_long: bool, collateral: u64, leverage: u8)
      if (d.length >= 18 && d.subarray(0, 8).equals(OPEN_IX)) {
        const leverage = d[17] ?? 0;
        return { isLong: d[8] === 1, sizeUsd: (Number(d.readBigUInt64LE(9)) / USDC_PRECISION) * leverage, leverage };
      }
    } catch {
      continue;
    }
  }
  return { isLong: null, sizeUsd: null, leverage: null };
}

/** Decoded trades & memo takes by signature. A confirmed transaction never changes, so each is read once. */
const MAX_DECODED_CACHE = 2_000;
const decoded = new Map<string, { trade: MarketTrade | null; take: Omit<MarketTake, "position"> | null }>();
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
 * The last 20 successful flick_perps transactions & Memo takes on perp market `marketId`, newest first.
 */
export async function marketTradesAndTakes(
  marketId: number,
  holders: readonly Holder[]
): Promise<{ trades: MarketTrade[]; takes: MarketTake[] }> {
  const connection = getConnection();
  const [market] = getMarketPda(marketId, DEFAULT_FLICK_PERPS_PROGRAM_ID);
  const marketKey = market.toBase58();
  const sigs = (await connection.getSignaturesForAddress(market, { limit: TRADE_LIMIT })).filter((s) => s.err === null);
  let reads = 0;
  for (const s of sigs) {
    if (decoded.has(s.signature) || reads >= MAX_NEW_READS) continue;
    reads++;
    const tx = await connection
      .getParsedTransaction(s.signature, { maxSupportedTransactionVersion: 0, commitment: "confirmed" })
      .catch(() => undefined);
    if (tx === undefined) break; // rate-limited: try the rest next time
    if (tx) {
      if (decoded.size >= MAX_DECODED_CACHE) decoded.delete(decoded.keys().next().value!);
      decoded.set(s.signature, {
        trade: decodeTrade(s.signature, s.blockTime ?? null, tx),
        take: decodeMemoTake(s.signature, s.blockTime ?? null, tx, marketKey),
      });
    }
  }
  const holderMap = new Map(holders.map((h) => [h.owner, h]));
  const trades = sigs.map((s) => decoded.get(s.signature)?.trade).filter((t): t is MarketTrade => Boolean(t));
  // Deduplicate takes to latest per author so one wallet cannot flood the takes tab.
  const seenAuthor = new Set<string>();
  const takes: MarketTake[] = [];
  for (const s of sigs) {
    const rawTake = decoded.get(s.signature)?.take;
    if (!rawTake || seenAuthor.has(rawTake.author)) continue;
    seenAuthor.add(rawTake.author);
    const h = holderMap.get(rawTake.author);
    takes.push({
      ...rawTake,
      position: h
        ? {
            side: h.isLong ? "long" : "short",
            label: `${h.leverage}x ${h.isLong ? "long" : "short"} · $${Math.round(h.sizeUsd)}`,
            entryUsd: h.entryUsd,
          }
        : null,
    });
  }
  return { trades, takes };
}

export async function marketTrades(marketId: number): Promise<MarketTrade[]> {
  return (await marketTradesAndTakes(marketId, [])).trades;
}

// ---------------------------------------------------------------- Prediction markets

/** One wallet's outcome tokens in a pm-AMM market (1 share pays $1 if its side wins). */
export interface PredictionHolder {
  owner: string;
  side: "yes" | "no";
  shares: number;
}

/** One trade on a pm-AMM market, read from the transaction's token balance changes. */
export interface PredictionTrade {
  signature: string;
  time: number | null;
  trader: string;
  action: "bought" | "sold";
  side: "yes" | "no";
  shares: number;
  /** USDC the trader paid (bought) or received (sold), when the transaction shows it. */
  usd: number | null;
}

/** SPL token account: mint at 0, owner at 32, amount (u64 LE) at 64. */
const TOKEN_ACCOUNT_SIZE = 165;
const SHARE_PRECISION = 1_000_000;
const predictionDecoded = new Map<string, { trade: PredictionTrade | null; take: Omit<MarketTake, "position"> | null }>();

async function outcomeHolders(mint: PublicKey, side: "yes" | "no"): Promise<PredictionHolder[]> {
  const accounts = await getConnection().getProgramAccounts(TOKEN_PROGRAM_ID, {
    filters: [{ dataSize: TOKEN_ACCOUNT_SIZE }, { memcmp: { offset: 0, bytes: mint.toBase58() } }],
    dataSlice: { offset: 32, length: 40 },
  });
  return accounts
    .map(({ account: { data } }) => ({
      owner: new PublicKey(data.subarray(0, 32)).toBase58(),
      side,
      shares: Number(data.readBigUInt64LE(32)) / SHARE_PRECISION,
    }))
    .filter((h) => h.shares > 0);
}

function decodeSwap(
  signature: string,
  time: number | null,
  tx: ParsedTransactionWithMeta,
  mints: { yes: string; no: string; usdc: string },
  market: string
): PredictionTrade | null {
  const pre = tx.meta?.preTokenBalances ?? [];
  const post = tx.meta?.postTokenBalances ?? [];
  const delta = (mint: string, owner: string) => {
    const amount = (list: typeof pre) =>
      list.filter((b) => b.mint === mint && b.owner === owner).reduce((s, b) => s + Number(b.uiTokenAmount.amount), 0);
    return (amount(post) - amount(pre)) / SHARE_PRECISION;
  };
  // The trader is the wallet whose YES or NO balance moved; the market's own vaults are skipped.
  const owners = [...new Set([...pre, ...post].map((b) => b.owner).filter((o): o is string => Boolean(o) && o !== market))];
  for (const owner of owners) {
    for (const side of ["yes", "no"] as const) {
      const d = delta(mints[side], owner);
      if (Math.abs(d) < 1e-9) continue;
      const usd = delta(mints.usdc, owner);
      return {
        signature,
        time,
        trader: owner,
        action: d > 0 ? "bought" : "sold",
        side,
        shares: Math.abs(d),
        usd: Math.abs(usd) > 1e-9 ? Math.abs(usd) : null,
      };
    }
  }
  return null;
}

/**
 * Holders (largest first), last 20 trades, and position-verified Memo takes of a pm-AMM market.
 */
export async function predictionActivity(
  marketPda: PublicKey
): Promise<{ holders: PredictionHolder[]; trades: PredictionTrade[]; takes: MarketTake[] } | null> {
  const connection = getConnection();
  pmClient ??= createReadOnlyPmAmmClient(connection, PM_AMM_PROGRAM_ID, DEVNET_USDC_MINT);
  const m = await (await pmClient).fetchMarket(marketPda).catch(() => null);
  if (!m) return null;
  const marketKey = marketPda.toBase58();
  const mints = { yes: m.yesMint.toBase58(), no: m.noMint.toBase58(), usdc: DEVNET_USDC_MINT.toBase58() };
  const [yesHolders, noHolders, sigs] = await Promise.all([
    outcomeHolders(m.yesMint, "yes").catch(() => []),
    outcomeHolders(m.noMint, "no").catch(() => []),
    connection.getSignaturesForAddress(marketPda, { limit: TRADE_LIMIT }).catch(() => []),
  ]);
  let reads = 0;
  for (const s of sigs) {
    if (s.err !== null || predictionDecoded.has(s.signature) || reads >= MAX_NEW_READS) continue;
    reads++;
    const tx = await connection
      .getParsedTransaction(s.signature, { maxSupportedTransactionVersion: 0, commitment: "confirmed" })
      .catch(() => undefined);
    if (tx === undefined) break;
    if (tx) {
      if (predictionDecoded.size >= MAX_DECODED_CACHE) predictionDecoded.delete(predictionDecoded.keys().next().value!);
      predictionDecoded.set(s.signature, {
        trade: decodeSwap(s.signature, s.blockTime ?? null, tx, mints, marketKey),
        take: decodeMemoTake(s.signature, s.blockTime ?? null, tx, marketKey),
      });
    }
  }
  const holders = [...yesHolders, ...noHolders].sort((a, b) => b.shares - a.shares);
  const holderMap = new Map<string, PredictionHolder>();
  for (const h of holders) {
    if (!holderMap.has(h.owner)) holderMap.set(h.owner, h);
  }
  const trades = sigs.map((s) => predictionDecoded.get(s.signature)?.trade).filter((t): t is PredictionTrade => Boolean(t));
  const seenAuthor = new Set<string>();
  const takes: MarketTake[] = [];
  for (const s of sigs) {
    const rawTake = predictionDecoded.get(s.signature)?.take;
    if (!rawTake || seenAuthor.has(rawTake.author)) continue;
    seenAuthor.add(rawTake.author);
    const h = holderMap.get(rawTake.author);
    takes.push({
      ...rawTake,
      position: h
        ? {
            side: h.side,
            label: `${h.shares.toFixed(1)} ${h.side}`,
          }
        : null,
    });
  }
  return { holders, trades, takes };
}

type PmClient = ReturnType<typeof createReadOnlyPmAmmClient>;
let pmClient: PmClient | undefined;
