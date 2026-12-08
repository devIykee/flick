import { DEFAULT_FLICK_PERPS_PROGRAM_ID } from "@flick/sdk";
import { Connection, PublicKey, TransactionInstruction } from "@solana/web3.js";

import { MEMO_V1_PROGRAM_ID } from "./social";

/**
 * Dedicated `$PREDICT` pm-AMM market ID namespace for user-created custom question markets:
 * `[5_000_000_000, 5_999_999_999]`. Disjoint from `Date.now()` Pyth markets (~1.7e12),
 * World (`6_000_000_000+`), Sports (`7_000_000_000+`), Panta (`8_000_000_000+`), and
 * Polymarket (`9_000_000_000+`).
 */
export const COMMUNITY_MARKET_ID_BASE = 5_000_000_000n;
export const COMMUNITY_MARKET_ID_SPAN = 1_000_000_000n;

/** SPL Memo payload prefix for keeper-signed community market moderation decisions. */
export const APPROVE_MEMO_PREFIX = "flick:approve:v1:";

/**
 * Deterministic, keyless PDA used solely as a read-only index account in SPL Memo v1 approval
 * transactions so `getSignaturesForAddress(APPROVALS_INDEX_KEY)` finds every moderation decision
 * cleanly without ever scrolling off behind high-frequency keeper Pyth/market transactions.
 */
export const APPROVALS_INDEX_KEY: PublicKey = PublicKey.findProgramAddressSync(
  [new TextEncoder().encode("approvals_v1")],
  DEFAULT_FLICK_PERPS_PROGRAM_ID
)[0];

/** Returns true when a pm-AMM `marketId` belongs to the user-created custom question namespace. */
export function isCommunityMarketId(marketId: bigint): boolean {
  return marketId >= COMMUNITY_MARKET_ID_BASE && marketId < COMMUNITY_MARKET_ID_BASE + COMMUNITY_MARKET_ID_SPAN;
}

/** Picks an unpredictable ID inside `[5_000_000_000, 5_999_999_999]` (works in browser & Node). */
export function generateCommunityMarketId(): bigint {
  let rand = Math.floor(Math.random() * 1_000_000_000);
  if (typeof globalThis.crypto?.getRandomValues === "function") {
    const buf = new Uint32Array(1);
    globalThis.crypto.getRandomValues(buf);
    rand = buf[0]! % 1_000_000_000;
  }
  return COMMUNITY_MARKET_ID_BASE + BigInt(rand);
}

/** Encodes a keeper moderation decision (`1` = approved for public feed, `0` = rejected/hidden). */
export function formatApproveMemo(marketPda: string, approved: boolean): string {
  return `${APPROVE_MEMO_PREFIX}${marketPda}:${approved ? "1" : "0"}`;
}

/**
 * Extracts a moderation decision from a raw SPL Memo string (including Solana RPC's `"[len] "` prefix).
 * Returns `null` if the string is not a valid `flick:approve:v1:` payload.
 */
export function parseApproveMemo(raw: string): { marketPda: string; approved: boolean } | null {
  const idx = raw.indexOf(APPROVE_MEMO_PREFIX);
  if (idx < 0) return null;
  const rest = raw.slice(idx + APPROVE_MEMO_PREFIX.length).trim();
  const sep = rest.indexOf(":");
  if (sep <= 0) return null;
  const marketPda = rest.slice(0, sep);
  const flag = rest.slice(sep + 1);
  if (flag !== "1" && flag !== "0") return null;
  // Basic base58 length guard
  if (marketPda.length < 32 || marketPda.length > 48) return null;
  return { marketPda, approved: flag === "1" };
}

/**
 * Builds an SPL Memo v1 instruction signed by `keeper` and tagged with the read-only
 * `APPROVALS_INDEX_KEY` PDA, recording whether `marketPda` is eligible for the public Flick feed.
 * Using SPL Memo v1 allows tagging `APPROVALS_INDEX_KEY` as a non-signer index account so approval
 * history never scrolls off behind frequent keeper Pyth/market transactions.
 */
export function buildApproveMarketIx(
  keeper: PublicKey,
  marketPda: PublicKey,
  approved: boolean
): TransactionInstruction {
  const payload = formatApproveMemo(marketPda.toBase58(), approved);
  return new TransactionInstruction({
    programId: MEMO_V1_PROGRAM_ID,
    keys: [
      { pubkey: keeper, isSigner: true, isWritable: false },
      { pubkey: APPROVALS_INDEX_KEY, isSigner: false, isWritable: false },
    ],
    data: Buffer.from(payload, "utf8"),
  });
}

const APPROVALS_TTL_MS = 30_000;
const MAX_VERIFIED_CACHE = 2_000;
let approvalsCache: { keeper: string; at: number; map: Map<string, boolean> } | null = null;
/** Bounded cache of `keeper:signature -> isValidKeeperSignedApproval` so verified txs are never re-fetched. */
const verifiedSigCache = new Map<string, boolean>();

function rememberVerified(key: string, valid: boolean): void {
  if (verifiedSigCache.size >= MAX_VERIFIED_CACHE) {
    const oldest = verifiedSigCache.keys().next().value;
    if (oldest !== undefined) verifiedSigCache.delete(oldest);
  }
  verifiedSigCache.set(key, valid);
}

/** Clears the in-memory approvals cache (called right after `/api/admin/action` posts a decision). */
export function invalidateApprovalsCache(): void {
  approvalsCache = null;
}

/**
 * Reads all keeper-signed community market approval decisions from chain via SPL Memo.
 * Queries both the dedicated `APPROVALS_INDEX_KEY` (permanent, zero noise) and the keeper's
 * recent history (limit 1,000, retroactive recovery for legacy v2 memos), then cryptographically
 * verifies that `keeperPubkey` actually signed each matching transaction so third parties cannot
 * spoof approvals by merely referencing the index or keeper address.
 *
 * Returns a Map of `marketPda -> true (approved) | false (rejected/hidden)`.
 * Markets absent from the map are `pending` admin review.
 */
export async function fetchCommunityApprovals(
  connection: Connection,
  keeperPubkey: PublicKey,
  force = false
): Promise<Map<string, boolean>> {
  const keeperStr = keeperPubkey.toBase58();
  if (!force && approvalsCache && approvalsCache.keeper === keeperStr && Date.now() - approvalsCache.at < APPROVALS_TTL_MS) {
    return approvalsCache.map;
  }

  const [indexSigs, legacyKeeperSigs] = await Promise.all([
    connection.getSignaturesForAddress(APPROVALS_INDEX_KEY, { limit: 1000 }, "confirmed").catch(() => null),
    connection.getSignaturesForAddress(keeperPubkey, { limit: 1000 }, "confirmed").catch(() => null),
  ]);

  if (!indexSigs && !legacyKeeperSigs) {
    if (approvalsCache && approvalsCache.keeper === keeperStr) return approvalsCache.map;
    return new Map<string, boolean>();
  }

  const seenSigs = new Set<string>();
  const candidates: {
    signature: string;
    slot: number;
    blockTime: number;
    parsed: { marketPda: string; approved: boolean };
  }[] = [];

  for (const list of [indexSigs, legacyKeeperSigs]) {
    if (!list) continue;
    for (const s of list) {
      if (s.err !== null || !s.memo || seenSigs.has(s.signature)) continue;
      seenSigs.add(s.signature);
      const parsed = parseApproveMemo(s.memo);
      if (!parsed) continue;
      candidates.push({
        signature: s.signature,
        slot: s.slot,
        blockTime: s.blockTime ?? 0,
        parsed,
      });
    }
  }

  // Sort newest-first across both streams so the latest keeper decision always wins.
  candidates.sort((a, b) => b.slot - a.slot || b.blockTime - a.blockTime);

  const map = new Map<string, boolean>();
  const unverified = candidates.filter((c) => !verifiedSigCache.has(`${keeperStr}:${c.signature}`));

  if (unverified.length > 0) {
    // Use individual getParsedTransaction calls (free-tier RPCs reject or return nulls on JSON-RPC batch arrays).
    for (let i = 0; i < unverified.length; i += 5) {
      const sub = unverified.slice(i, i + 5);
      const res = await Promise.all(
        sub.map((c) =>
          connection
            .getParsedTransaction(c.signature, { maxSupportedTransactionVersion: 0, commitment: "confirmed" })
            .catch(() => null)
        )
      );
      for (let j = 0; j < sub.length; j++) {
        const c = sub[j]!;
        const tx = res[j];
        // Don't cache transient RPC nulls so the next refresh can verify them.
        if (!tx) continue;
        const signedByKeeper =
          !tx.meta?.err &&
          tx.transaction.message.accountKeys.some((k) => k.signer && k.pubkey.equals(keeperPubkey));
        rememberVerified(`${keeperStr}:${c.signature}`, signedByKeeper);
      }
    }
  }

  for (const c of candidates) {
    if (verifiedSigCache.get(`${keeperStr}:${c.signature}`) !== true) continue;
    // Candidates are sorted newest-first, so the first valid entry per market is its latest status.
    if (!map.has(c.parsed.marketPda)) {
      map.set(c.parsed.marketPda, c.parsed.approved);
    }
  }

  const partialFailure = !indexSigs || !legacyKeeperSigs;
  if (partialFailure && map.size === 0 && approvalsCache && approvalsCache.keeper === keeperStr && approvalsCache.map.size > 0) {
    return approvalsCache.map;
  }

  approvalsCache = { keeper: keeperStr, at: Date.now(), map };
  return map;
}
