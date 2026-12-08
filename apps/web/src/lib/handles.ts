import "./buffer-polyfill";

import { DEFAULT_FLICK_PERPS_PROGRAM_ID } from "@flick/sdk";
import { Connection, PublicKey, TransactionInstruction } from "@solana/web3.js";
import bs58 from "bs58";

import { MEMO_V1_PROGRAM_ID } from "./social";

/** SPL Memo v1 payload prefix for on-chain wallet-signed usernames (`flick:handle:v1:<handle>`). */
export const HANDLE_MEMO_PREFIX = "flick:handle:v1:";

/**
 * Deterministic, keyless PDA used solely as a read-only index account in SPL Memo v1 username
 * transactions so `getSignaturesForAddress(HANDLES_INDEX_KEY)` discovers every Flick username
 * claim on-chain in one RPC call — zero external DB, zero custom contract required.
 */
export const HANDLES_INDEX_KEY: PublicKey = PublicKey.findProgramAddressSync(
  [new TextEncoder().encode("handles_v1")],
  DEFAULT_FLICK_PERPS_PROGRAM_ID
)[0];

export const HANDLE_MIN_LEN = 3;
export const HANDLE_MAX_LEN = 16;
const HANDLE_RE = /^[a-z0-9][a-z0-9_]{2,15}$/;

const RESERVED_HANDLES = new Set([
  "admin",
  "flick",
  "keeper",
  "support",
  "mod",
  "moderator",
  "official",
  "system",
  "team",
  "founder",
  "you",
  "null",
  "undefined",
]);

/** Normalizes raw user input into a lowercase handle without leading `@`. */
export function normalizeHandle(raw: string): string {
  return raw.trim().replace(/^@+/, "").toLowerCase();
}

/** Validates a Flick username (`3–16` chars, `a–z`, `0–9`, `_`, not reserved). */
export function validateHandle(raw: string): { ok: true; handle: string } | { ok: false; error: string } {
  const handle = normalizeHandle(raw);
  if (handle.length < HANDLE_MIN_LEN) return { ok: false, error: `at least ${HANDLE_MIN_LEN} characters` };
  if (handle.length > HANDLE_MAX_LEN) return { ok: false, error: `max ${HANDLE_MAX_LEN} characters` };
  if (!HANDLE_RE.test(handle)) return { ok: false, error: "letters, numbers, and _ only" };
  if (RESERVED_HANDLES.has(handle)) return { ok: false, error: "that handle is reserved" };
  return { ok: true, handle };
}

/** Formats a validated handle into its on-chain Memo payload. */
export function formatHandleMemo(raw: string): string {
  const res = validateHandle(raw);
  if (!res.ok) throw new Error(res.error);
  return `${HANDLE_MEMO_PREFIX}${res.handle}`;
}

/** Extracts a valid handle from a raw Solana RPC memo string (handling `"[len] "` prefixes). */
export function parseHandleMemo(raw: string): string | null {
  const idx = raw.indexOf(HANDLE_MEMO_PREFIX);
  if (idx < 0) return null;
  const candidate = raw.slice(idx + HANDLE_MEMO_PREFIX.length).trim().split(/\s+/)[0] ?? "";
  const v = validateHandle(candidate);
  return v.ok ? v.handle : null;
}

/**
 * Builds an on-chain username claim instruction using SPL Memo v1 (`Memo1Uhk…MNo`).
 * Passes `signer` (the wallet claiming the handle) and `HANDLES_INDEX_KEY` (read-only) so the
 * global registry indexes it automatically while only `signer` needs to sign.
 */
export function buildSetHandleIx(signer: PublicKey, rawHandle: string): TransactionInstruction {
  const payload = formatHandleMemo(rawHandle);
  return new TransactionInstruction({
    programId: MEMO_V1_PROGRAM_ID,
    keys: [
      { pubkey: signer, isSigner: true, isWritable: false },
      { pubkey: HANDLES_INDEX_KEY, isSigner: false, isWritable: false },
    ],
    data: Buffer.from(payload, "utf8"),
  });
}

export interface HandleRegistry {
  /** Maps base58 wallet pubkey → lowercase handle (without `@`). */
  byWallet: Record<string, string>;
  /** Maps lowercase handle (without `@`) → base58 wallet pubkey. */
  byHandle: Record<string, string>;
  updatedAt: number;
}

const REGISTRY_TTL_MS = 30_000;
let cache: { at: number; value: HandleRegistry } | null = null;
let inflight: Promise<HandleRegistry> | null = null;

/**
 * Deterministic message signed by the user's Ed25519 wallet when claiming or renaming a `@handle`
 * via `POST /api/handles` (Neon Postgres fast path with cryptographic signer proof).
 */
export function formatHandleSignMessage(rawHandle: string, tsSec: number): string {
  const v = validateHandle(rawHandle);
  if (!v.ok) throw new Error(v.error);
  return `flick:handle:claim:v1:${v.handle}:${Math.floor(tsSec)}`;
}

/** Permanent per-signature cache (bounded): a confirmed handle claim transaction never changes. */
const MAX_DECODED_CLAIMS = 2_000;
const decodedClaims = new Map<string, { signer: string; handle: string } | null>();

function rememberClaim(sig: string, claim: { signer: string; handle: string } | null): void {
  if (decodedClaims.size >= MAX_DECODED_CLAIMS) {
    const oldest = decodedClaims.keys().next().value;
    if (oldest !== undefined) decodedClaims.delete(oldest);
  }
  decodedClaims.set(sig, claim);
}

function extractHandleFromTx(
  tx: NonNullable<Awaited<ReturnType<Connection["getParsedTransaction"]>>>,
  fallbackMemo: string | null | undefined
): { signer: string; handle: string } | null {
  if (tx.meta?.err) return null;
  const signer = tx.transaction.message.accountKeys.find((k) => k.signer)?.pubkey.toBase58();
  if (!signer) return null;

  if (fallbackMemo) {
    const h = parseHandleMemo(fallbackMemo);
    if (h) return { signer, handle: h };
  }

  for (const ix of tx.transaction.message.instructions) {
    if (!ix.programId.equals(MEMO_V1_PROGRAM_ID)) continue;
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
    const h = parseHandleMemo(raw);
    if (h) return { signer, handle: h };
  }
  return null;
}

/**
 * Reconstructs the global first-come-first-served Flick username registry directly from Solana
 * SPL Memo v1 transactions referencing `HANDLES_INDEX_KEY`.
 *
 * Uses single `getParsedTransaction` calls (never JSON-RPC batch arrays, which free-tier RPCs
 * reject or silently return nulls for) with permanent per-signature caching.
 */
export async function fetchHandleRegistry(connection: Connection, force = false): Promise<HandleRegistry> {
  if (!force && cache && Date.now() - cache.at < REGISTRY_TTL_MS) {
    return cache.value;
  }
  if (!force && inflight) return inflight;

  const run = async (): Promise<HandleRegistry> => {
    let sigs = await connection.getSignaturesForAddress(HANDLES_INDEX_KEY, { limit: 250 }).catch(() => null);
    if (!sigs) {
      await new Promise((r) => setTimeout(r, 300));
      sigs = await connection.getSignaturesForAddress(HANDLES_INDEX_KEY, { limit: 250 }).catch(() => null);
    }
    if (!sigs) {
      if (cache) return cache.value;
      return { byWallet: {}, byHandle: {}, updatedAt: Date.now() };
    }

    const validSigs = sigs.filter((s) => s.err === null);
    const byWallet: Record<string, string> = {};
    const byHandle: Record<string, string> = {};

    if (validSigs.length > 0) {
      // Oldest first so first-come-first-served ownership is deterministic.
      const chronological = [...validSigs].reverse();

      for (const s of chronological) {
        if (decodedClaims.has(s.signature)) continue;
        // Skip clearly unrelated memos if memo string is present and doesn't match prefix.
        if (s.memo && !parseHandleMemo(s.memo)) {
          rememberClaim(s.signature, null);
          continue;
        }
        const tx = await connection
          .getParsedTransaction(s.signature, { maxSupportedTransactionVersion: 0, commitment: "confirmed" })
          .catch(() => undefined);
        // Only cache definitive results (don't permanently cache transient RPC errors).
        if (tx === undefined) continue;
        rememberClaim(s.signature, tx ? extractHandleFromTx(tx, s.memo) : null);
      }

      for (const s of chronological) {
        const claim = decodedClaims.get(s.signature);
        if (!claim) continue;
        const existingOwner = byHandle[claim.handle];
        // Ignore attempts to steal a handle currently owned by another wallet.
        if (existingOwner && existingOwner !== claim.signer) continue;

        // Release this signer's previous handle if they are renaming.
        const prevHandle = byWallet[claim.signer];
        if (prevHandle && prevHandle !== claim.handle) {
          delete byHandle[prevHandle];
        }
        byWallet[claim.signer] = claim.handle;
        byHandle[claim.handle] = claim.signer;
      }
    }

    const value: HandleRegistry = { byWallet, byHandle, updatedAt: Date.now() };
    cache = { at: Date.now(), value };
    return value;
  };

  const p = run().finally(() => {
    if (inflight === p) inflight = null;
  });
  inflight = p;
  return p;
}
