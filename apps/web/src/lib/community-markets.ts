import { Connection, PublicKey, TransactionInstruction } from "@solana/web3.js";

import { MEMO_PROGRAM_ID } from "./social";

/**
 * Dedicated `$PREDICT` pm-AMM market ID namespace for user-created custom question markets:
 * `[5_000_000_000, 5_999_999_999]`. Disjoint from `Date.now()` Pyth markets (~1.7e12),
 * World (`6_000_000_000+`), Sports (`7_000_000_000+`), Panta (`8_000_000_000+`), and
 * Polymarket (`9_000_000_000+`).
 */
export const COMMUNITY_MARKET_ID_BASE = 5_000_000_000n;
export const COMMUNITY_MARKET_ID_SPAN = 1_000_000_000n;

/** SPL Memo v2 payload prefix for keeper-signed community market moderation decisions. */
export const APPROVE_MEMO_PREFIX = "flick:approve:v1:";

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
 * Builds an SPL Memo v2 instruction signed by `keeper` recording whether `marketPda` is eligible
 * to appear on the public Flick feed. SPL Memo v2 requires every passed account to be a signer,
 * so only `keeper` is passed (and `marketPda` lives inside the UTF-8 payload).
 */
export function buildApproveMarketIx(
  keeper: PublicKey,
  marketPda: PublicKey,
  approved: boolean
): TransactionInstruction {
  const payload = formatApproveMemo(marketPda.toBase58(), approved);
  return new TransactionInstruction({
    programId: MEMO_PROGRAM_ID,
    keys: [{ pubkey: keeper, isSigner: true, isWritable: false }],
    data: Buffer.from(payload, "utf8"),
  });
}

const APPROVALS_TTL_MS = 30_000;
let approvalsCache: { keeper: string; at: number; map: Map<string, boolean> } | null = null;

/** Clears the in-memory approvals cache (called right after `/api/admin/action` posts a decision). */
export function invalidateApprovalsCache(): void {
  approvalsCache = null;
}

/**
 * Reads all keeper-signed community market approval decisions from chain via SPL Memo v2.
 * Cryptographically verifies that `keeperPubkey` actually signed each matching transaction so
 * third parties cannot spoof approvals by merely referencing the keeper address.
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

  const map = new Map<string, boolean>();
  const sigs = await connection.getSignaturesForAddress(keeperPubkey, { limit: 150 }).catch(() => []);
  const candidates: { signature: string; parsed: { marketPda: string; approved: boolean } }[] = [];

  for (const s of sigs) {
    if (s.err !== null || !s.memo) continue;
    const parsed = parseApproveMemo(s.memo);
    if (!parsed) continue;
    candidates.push({ signature: s.signature, parsed });
  }

  if (candidates.length > 0) {
    // Try batch RPC first; fall back to individual fetches on providers that block JSON-RPC batches (e.g. Helius free tier).
    let txs: (Awaited<ReturnType<Connection["getParsedTransaction"]>> | null)[] | null = null;
    try {
      txs = await connection.getParsedTransactions(
        candidates.map((c) => c.signature),
        { maxSupportedTransactionVersion: 0, commitment: "confirmed" }
      );
    } catch {
      txs = null;
    }
    if (!txs) {
      txs = [];
      for (let i = 0; i < candidates.length; i += 5) {
        const sub = candidates.slice(i, i + 5);
        const res = await Promise.all(
          sub.map((c) =>
            connection
              .getParsedTransaction(c.signature, { maxSupportedTransactionVersion: 0, commitment: "confirmed" })
              .catch(() => null)
          )
        );
        txs.push(...res);
      }
    }

    for (let i = 0; i < candidates.length; i++) {
      const c = candidates[i]!;
      const tx = txs[i];
      if (!tx || tx.meta?.err) continue;
      const signedByKeeper = tx.transaction.message.accountKeys.some(
        (k) => k.signer && k.pubkey.equals(keeperPubkey)
      );
      if (!signedByKeeper) continue;
      // Signatures arrive newest-first, so the first valid entry per market is its latest status.
      if (!map.has(c.parsed.marketPda)) {
        map.set(c.parsed.marketPda, c.parsed.approved);
      }
    }
  }

  approvalsCache = { keeper: keeperStr, at: Date.now(), map };
  return map;
}
