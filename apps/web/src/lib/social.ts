import { PublicKey, TransactionInstruction } from "@solana/web3.js";

/** Official Solana SPL Memo v2 program (devnet & mainnet). */
export const MEMO_PROGRAM_ID = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");

/** Prefix identifying a Flick skin-in-the-game take stored in a Solana Memo instruction. */
export const TAKE_MEMO_PREFIX = "flick:take:v1:";

/** Maximum length for an on-chain micro-thesis take. */
export const MAX_TAKE_LEN = 140;

/**
 * Strips control characters and trims a take to `MAX_TAKE_LEN` plain-text characters.
 * Returns `null` if empty after sanitization.
 */
export function sanitizeTakeText(raw: string): string | null {
  const cleaned = raw
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_TAKE_LEN);
  return cleaned.length > 0 ? cleaned : null;
}

/** Encodes a take payload for the Solana Memo program. */
export function formatTakeMemo(marketKey: string, text: string): string {
  const clean = sanitizeTakeText(text);
  if (!clean) throw new Error("take cannot be empty");
  return `${TAKE_MEMO_PREFIX}${marketKey}:${clean}`;
}

/**
 * Parses a raw Solana Memo payload for `expectedMarketKey`.
 * Returns the sanitized take text, or `null` if the memo does not match.
 */
export function parseTakeMemo(raw: string, expectedMarketKey: string): string | null {
  const prefix = `${TAKE_MEMO_PREFIX}${expectedMarketKey}:`;
  if (!raw.startsWith(prefix)) return null;
  return sanitizeTakeText(raw.slice(prefix.length));
}

/**
 * SPL Memo v1. Unlike v2 it does not require every passed account to sign, so a standalone take
 * can carry the market's address (read-only) and be found by `getSignaturesForAddress(market)`.
 */
export const MEMO_V1_PROGRAM_ID = new PublicKey("Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo");

/** True for either SPL Memo program, as take parsers must accept both. */
export function isMemoProgram(programId: PublicKey): boolean {
  return programId.equals(MEMO_PROGRAM_ID) || programId.equals(MEMO_V1_PROGRAM_ID);
}

/**
 * Builds an on-chain Take: an SPL Memo with the take text, no custom program.
 * - `withTrade`: the take rides in a trade's own transaction, which already touches the market,
 *   so a Memo v2 signed by the trader is enough.
 * - standalone: Memo v2 fails ("missing required signature") when given an account that does
 *   not sign, so the market's address is passed to Memo v1 instead, which indexes the take
 *   under the market alongside its trades.
 */
export function buildTakeIx(signer: PublicKey, marketKey: PublicKey, text: string, withTrade = false): TransactionInstruction {
  const data = Buffer.from(formatTakeMemo(marketKey.toBase58(), text), "utf8");
  return withTrade
    ? new TransactionInstruction({ programId: MEMO_PROGRAM_ID, keys: [{ pubkey: signer, isSigner: true, isWritable: false }], data })
    : new TransactionInstruction({
        programId: MEMO_V1_PROGRAM_ID,
        keys: [
          { pubkey: signer, isSigner: true, isWritable: false },
          { pubkey: marketKey, isSigner: false, isWritable: false },
        ],
        data,
      });
}

/**
 * Bayesian-shrunk Brier score (`m = 3` pseudo-observations at the `0.25` coin-flip prior).
 * Prevents 1-bet luck from topping the forecaster leaderboard while remaining strictly proper
 * in expectation for all `N` (Brier 1950; Tetlock & Mellers 2015).
 */
export function shrunkBrierScore(squaredErrorSum: number, count: number, priorWeight = 3): number {
  if (count <= 0) return 0.25;
  return (squaredErrorSum + priorWeight * 0.25) / (count + priorWeight);
}

/** Brier skill percentage relative to a naive 50/50 forecaster (`0.25`). Positive = better than chance. */
export function brierSkillPct(brier: number): number {
  return Math.round((1 - brier / 0.25) * 100);
}

export interface ShareReceiptParams {
  cardId: string;
  title: string;
  kind: "perp" | "prediction";
  side?: "long" | "short" | "yes" | "no";
  price?: string;
  prob?: number;
  lev?: number;
  entry?: string;
  pnl?: string;
  ref?: string;
}

/** Builds a deep-linked share URL that pins `cardId` at slot 0 and renders a dynamic OG card. */
export function buildShareUrl(origin: string, params: ShareReceiptParams): string {
  const q = new URLSearchParams();
  q.set("card", params.cardId);
  q.set("title", params.title.slice(0, 90));
  q.set("kind", params.kind);
  if (params.side) q.set("side", params.side);
  if (params.price) q.set("price", params.price);
  if (params.prob !== undefined && Number.isFinite(params.prob)) q.set("prob", String(Math.round(params.prob * 100)));
  if (params.lev) q.set("lev", String(params.lev));
  if (params.entry) q.set("entry", params.entry);
  if (params.pnl) q.set("pnl", params.pnl);
  if (params.ref) q.set("ref", params.ref.slice(0, 44));
  return `${origin}/?${q.toString()}`;
}

/**
 * Post-swipe crowd contrast label (Bikhchandani et al. 1992; Dursun et al. 2026):
 * tells the trader whether they aligned with or faded the crowd *after* committing.
 */
export function crowdContrastLabel(
  direction: "left" | "right",
  kind: "perp" | "prediction",
  sentimentPct: number | null
): string | null {
  if (sentimentPct === null || !Number.isFinite(sentimentPct)) return null;
  const longPct = Math.round(Math.min(100, Math.max(0, sentimentPct)));
  const shortPct = 100 - longPct;
  const wentUp = direction === "right";
  const mySidePct = wentUp ? longPct : shortPct;
  const oppSidePct = 100 - mySidePct;
  const oppWord = kind === "perp" ? (wentUp ? "short" : "long") : wentUp ? "no" : "yes";
  if (oppSidePct >= 55) return `faded ${oppSidePct}% ${oppWord}`;
  if (mySidePct >= 55) return `with ${mySidePct}% crowd`;
  return null;
}
