"use client";

import "./buffer-polyfill";

import {
  DEFAULT_FLICK_PERPS_PROGRAM_ID,
  DEFAULT_FLICK_RESOLVER_PROGRAM_ID,
  PM_AMM_PROGRAM_ID,
} from "@flick/sdk";
import { ASSOCIATED_TOKEN_PROGRAM_ID, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { ComputeBudgetProgram, Keypair, PublicKey, SystemProgram, type Transaction } from "@solana/web3.js";
import bs58 from "bs58";
import nacl from "tweetnacl";

import { MEMO_PROGRAM_ID, MEMO_V1_PROGRAM_ID } from "./social";

const LEGACY_LOCALSTORAGE_KEY = "flick_devnet_wallet_v1";
const PASSKEY_STORAGE_KEY = "flick_passkey_v1";
const DB_NAME = "flick_key_vault_v2";
const STORE_NAME = "vault";
const ACTIVE_KEY = "active";

/**
 * RFC 8410 PKCS#8 DER prefix for a 32-byte Ed25519 private key seed (16 bytes).
 * Appending a 32-byte Ed25519 seed yields a valid 48-byte PKCS#8 DER key accepted by
 * `crypto.subtle.importKey("pkcs8", ..., { name: "Ed25519" }, false, ["sign"])` across
 * Chrome 137+, Edge 137+, Safari 17+, and Firefox 129+.
 */
const PKCS8_ED25519_PREFIX = new Uint8Array([
  0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20,
]);

/** Security posture of the active embedded wallet signer. */
export type SecurityMode = "hardware-passkey" | "webcrypto-vault" | "encrypted-vault" | "memory";

/**
 * Narrow capability interface exposed to the app — raw private key bytes never leave this module
 * during normal signing.
 */
export interface VaultSigner {
  readonly publicKey: PublicKey;
  readonly securityMode: SecurityMode;
  readonly passkeyLinked: boolean;
  /** Signs raw message bytes silently (zero biometric prompts per trade). */
  signMessage(message: Uint8Array): Promise<Uint8Array>;
  /**
   * Exports the base58 64-byte Solana secret key ONLY on explicit user request.
   * For passkey-linked wallets (where no raw/encrypted key exists in storage at all),
   * `reauthPasskey` must re-derive the keypair via WebAuthn PRF (biometric gate).
   */
  exportSecretKeyBase58(reauthPasskey?: () => Promise<Keypair>): Promise<string>;
}

interface EncryptedSeedBlob {
  wrappingKey: CryptoKey; // non-extractable AES-256-GCM CryptoKey
  iv: Uint8Array;
  ciphertext: ArrayBuffer;
}

interface VaultRecord {
  id: string;
  version: 2;
  publicKey: string;
  passkeyLinked: boolean;
  /** Non-extractable WebCrypto Ed25519 CryptoKey (`extractable: false`) when browser supports it. */
  signingKey?: CryptoKey;
  /**
   * AES-256-GCM encrypted seed wrapped under a non-extractable CryptoKey.
   * NEVER stored when `passkeyLinked === true` and `signingKey` is present (passkey re-derives
   * on export, so zero extractable key material exists in browser storage).
   */
  encryptedSeed?: EncryptedSeedBlob;
  createdAt: number;
}

/** Explicit allowlist of Solana programs this embedded browser signer is permitted to sign for. */
const ALLOWED_PROGRAM_IDS = new Set<string>([
  (process.env.NEXT_PUBLIC_FLICK_PERPS_PROGRAM_ID ?? DEFAULT_FLICK_PERPS_PROGRAM_ID.toBase58()).trim(),
  (process.env.NEXT_PUBLIC_FLICK_RESOLVER_PROGRAM_ID ?? DEFAULT_FLICK_RESOLVER_PROGRAM_ID.toBase58()).trim(),
  (process.env.NEXT_PUBLIC_PM_AMM_PROGRAM_ID ?? PM_AMM_PROGRAM_ID.toBase58()).trim(),
  TOKEN_PROGRAM_ID.toBase58(),
  ASSOCIATED_TOKEN_PROGRAM_ID.toBase58(),
  ComputeBudgetProgram.programId.toBase58(),
  SystemProgram.programId.toBase58(),
  MEMO_PROGRAM_ID.toBase58(),
  MEMO_V1_PROGRAM_ID.toBase58(),
]);

const TOKEN_PROGRAM_STR = TOKEN_PROGRAM_ID.toBase58();
const SYSTEM_PROGRAM_STR = SystemProgram.programId.toBase58();
/** Permitted SPL Token opcodes: Transfer (3), Burn (8), CloseAccount (9). Explicitly blocks Approve (4) & SetAuthority (6). */
const ALLOWED_TOKEN_OPCODES = new Set([3, 8, 9]);
/** Permitted SystemProgram opcode: Transfer (2). Explicitly blocks Assign (1) & Allocate (8). */
const SYSTEM_TRANSFER_OPCODE = 2;

/**
 * Defense-in-depth transaction guard: refuses to silently sign any instruction targeting a program
 * outside Flick's explicit allowlist, and restricts SPL Token & SystemProgram to safe opcodes
 * (blocking Approve, SetAuthority, Assign, and Allocate takeovers).
 */
export function assertAllowedTransaction(tx: Transaction): void {
  if (!tx.instructions || tx.instructions.length === 0) {
    throw new Error("refusing to sign empty transaction");
  }
  for (const ix of tx.instructions) {
    const pid = ix.programId.toBase58();
    if (!ALLOWED_PROGRAM_IDS.has(pid)) {
      throw new Error(`blocked unauthorized program in transaction: ${pid}`);
    }
    if (pid === TOKEN_PROGRAM_STR) {
      const opcode = ix.data[0] ?? -1;
      if (!ALLOWED_TOKEN_OPCODES.has(opcode)) {
        throw new Error(`blocked unauthorized SPL Token instruction opcode: ${opcode}`);
      }
    } else if (pid === SYSTEM_PROGRAM_STR) {
      const opcode =
        ix.data.byteLength >= 4
          ? new DataView(ix.data.buffer, ix.data.byteOffset, ix.data.byteLength).getUint32(0, true)
          : -1;
      if (opcode !== SYSTEM_TRANSFER_OPCODE) {
        throw new Error(`blocked unauthorized SystemProgram instruction opcode: ${opcode}`);
      }
    }
  }
}

function zeroize(buf: Uint8Array | null | undefined): void {
  if (buf) buf.fill(0);
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function hasSubtle(): boolean {
  return typeof globalThis !== "undefined" && Boolean(globalThis.crypto?.subtle);
}

function openVaultDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: "id" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbGet(db: IDBDatabase, key: string): Promise<VaultRecord | null> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = () => resolve((req.result as VaultRecord | undefined) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbPut(db: IDBDatabase, record: VaultRecord): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

/** Tries to import a 32-byte Ed25519 seed as a non-extractable WebCrypto `CryptoKey`. */
async function tryImportNonExtractableEd25519(seed32: Uint8Array): Promise<CryptoKey | null> {
  if (!hasSubtle() || seed32.length !== 32) return null;
  const pkcs8 = new Uint8Array(48);
  pkcs8.set(PKCS8_ED25519_PREFIX, 0);
  pkcs8.set(seed32, 16);
  try {
    const key = await crypto.subtle.importKey("pkcs8", pkcs8, { name: "Ed25519" }, false, ["sign"]);
    // Smoke-test sign once to ensure full browser engine support (not just import).
    await crypto.subtle.sign({ name: "Ed25519" }, key, new Uint8Array([0]));
    return key;
  } catch {
    return null;
  } finally {
    zeroize(pkcs8);
  }
}

/** Encrypts a 32-byte seed under a freshly generated non-extractable AES-256-GCM wrapping key. */
async function encryptSeedWithNonExtractableAes(seed32: Uint8Array): Promise<EncryptedSeedBlob> {
  const wrappingKey = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, wrappingKey, toArrayBuffer(seed32));
  return { wrappingKey, iv, ciphertext };
}

async function decryptSeed(blob: EncryptedSeedBlob): Promise<Uint8Array> {
  const iv = new Uint8Array(blob.iv);
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, blob.wrappingKey, blob.ciphertext);
  return new Uint8Array(plain);
}

function scrubLegacyLocalStorage(): void {
  try {
    window.localStorage.removeItem(LEGACY_LOCALSTORAGE_KEY);
  } catch {
    // Ignore when storage is blocked.
  }
}

function readLegacyPasskeyAddress(): string | null {
  try {
    const raw = window.localStorage.getItem(PASSKEY_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { address?: string };
    return typeof parsed.address === "string" ? parsed.address : null;
  } catch {
    return null;
  }
}

function requestPersistentStorage(): void {
  try {
    if (typeof navigator !== "undefined" && navigator.storage?.persist) {
      void navigator.storage.persist().catch(() => undefined);
    }
  } catch {
    // Non-critical.
  }
}

function signerFromRecord(record: VaultRecord): VaultSigner {
  const publicKey = new PublicKey(record.publicKey);
  const hasWebCryptoEd25519 = Boolean(record.signingKey);
  const securityMode: SecurityMode = hasWebCryptoEd25519
    ? record.passkeyLinked
      ? "hardware-passkey"
      : "webcrypto-vault"
    : "encrypted-vault";

  return {
    publicKey,
    securityMode,
    passkeyLinked: record.passkeyLinked,
    async signMessage(message: Uint8Array): Promise<Uint8Array> {
      if (record.signingKey) {
        const sig = await crypto.subtle.sign({ name: "Ed25519" }, record.signingKey, toArrayBuffer(message));
        return new Uint8Array(sig);
      }
      if (!record.encryptedSeed) {
        throw new Error("vault signing key unavailable");
      }
      const seed = await decryptSeed(record.encryptedSeed);
      const kp = Keypair.fromSeed(seed);
      try {
        return nacl.sign.detached(message, kp.secretKey);
      } finally {
        zeroize(seed);
        zeroize(kp.secretKey);
      }
    },
    async exportSecretKeyBase58(reauthPasskey?: () => Promise<Keypair>): Promise<string> {
      if (record.passkeyLinked && !record.encryptedSeed) {
        if (!reauthPasskey) {
          throw new Error("Passkey verification is required to export this private key.");
        }
        const kp = await reauthPasskey();
        try {
          if (!kp.publicKey.equals(publicKey)) {
            throw new Error("Passkey did not match the active wallet.");
          }
          return bs58.encode(kp.secretKey);
        } finally {
          zeroize(kp.secretKey);
        }
      }
      if (!record.encryptedSeed) {
        throw new Error("This key is non-extractable.");
      }
      const seed = await decryptSeed(record.encryptedSeed);
      const kp = Keypair.fromSeed(seed);
      try {
        return bs58.encode(kp.secretKey);
      } finally {
        zeroize(seed);
        zeroize(kp.secretKey);
      }
    },
  };
}

function memorySignerFromKeypair(kp: Keypair, passkeyLinked = false): VaultSigner {
  const publicKey = kp.publicKey;
  const secretCopy = new Uint8Array(kp.secretKey);
  return {
    publicKey,
    securityMode: "memory",
    passkeyLinked,
    async signMessage(message: Uint8Array): Promise<Uint8Array> {
      return nacl.sign.detached(message, secretCopy);
    },
    async exportSecretKeyBase58(): Promise<string> {
      return bs58.encode(secretCopy);
    },
  };
}

async function buildVaultRecord(keypair: Keypair, passkeyLinked: boolean): Promise<VaultRecord | null> {
  if (!hasSubtle()) return null;
  const seed = keypair.secretKey.slice(0, 32);
  try {
    const signingKey = await tryImportNonExtractableEd25519(seed);
    // For passkey-linked wallets on WebCrypto Ed25519 browsers, store ZERO extractable/encrypted
    // seed bytes at all — only the opaque non-extractable CryptoKey handle lives in IndexedDB.
    // Export re-derives on demand via Face ID / Touch ID.
    const needsEncryptedSeed = !signingKey || !passkeyLinked;
    const encryptedSeed = needsEncryptedSeed ? await encryptSeedWithNonExtractableAes(seed) : undefined;
    return {
      id: ACTIVE_KEY,
      version: 2,
      publicKey: keypair.publicKey.toBase58(),
      passkeyLinked,
      signingKey: signingKey ?? undefined,
      encryptedSeed,
      createdAt: Date.now(),
    };
  } finally {
    zeroize(seed);
  }
}

/**
 * Checks whether the IndexedDB key vault can be written to (used before sweeping funds during
 * passkey or key-import switches so Private Browsing can never orphan funds).
 */
export async function isVaultWritable(): Promise<boolean> {
  const db = await openVaultDb();
  if (!db) return false;
  try {
    const ok = await new Promise<boolean>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, "readwrite");
        const store = tx.objectStore(STORE_NAME);
        store.put({ id: "__probe__" });
        store.delete("__probe__");
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
        tx.onabort = () => resolve(false);
      } catch {
        resolve(false);
      }
    });
    return ok;
  } finally {
    db.close();
  }
}

/** Permanently deletes the active key record from the IndexedDB vault and scrubs legacy localStorage. */
export async function clearVault(): Promise<void> {
  scrubLegacyLocalStorage();
  const db = await openVaultDb();
  if (!db) return;
  try {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, "readwrite");
        tx.objectStore(STORE_NAME).delete(ACTIVE_KEY);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch {
        resolve();
      }
    });
  } finally {
    db.close();
  }
}

/**
 * Persists a keypair into IndexedDB, preferring a non-extractable WebCrypto `Ed25519` `CryptoKey`
 * and automatically falling back to a non-extractable `AES-256-GCM` wrapped seed if a browser's
 * IndexedDB rejects structured-cloning Curve25519 keys (`DataCloneError`, e.g. older Safari 17.0).
 */
async function persistVaultRecord(
  db: IDBDatabase,
  keypair: Keypair,
  passkeyLinked: boolean
): Promise<VaultRecord | null> {
  const primary = await buildVaultRecord(keypair, passkeyLinked);
  if (!primary) return null;
  if (await idbPut(db, primary)) return primary;

  if (primary.signingKey && hasSubtle()) {
    const seed = keypair.secretKey.slice(0, 32);
    try {
      const encryptedSeed = primary.encryptedSeed ?? (await encryptSeedWithNonExtractableAes(seed));
      const fallback: VaultRecord = {
        id: ACTIVE_KEY,
        version: 2,
        publicKey: keypair.publicKey.toBase58(),
        passkeyLinked,
        encryptedSeed,
        createdAt: Date.now(),
      };
      if (await idbPut(db, fallback)) return fallback;
    } finally {
      zeroize(seed);
    }
  }
  return null;
}

/**
 * Saves `keypair` into the non-extractable IndexedDB key vault and scrubs any legacy plaintext
 * `localStorage` wallet entry. Always zeroizes temporary buffers.
 */
export async function saveKeypairToVault(
  keypair: Keypair,
  opts: { passkeyLinked: boolean }
): Promise<boolean> {
  const db = await openVaultDb();
  if (!db) return false;
  try {
    const saved = await persistVaultRecord(db, keypair, opts.passkeyLinked);
    if (saved) {
      scrubLegacyLocalStorage();
      requestPersistentStorage();
      return true;
    }
    return false;
  } finally {
    db.close();
  }
}

/**
 * Loads the active non-extractable `VaultSigner` from IndexedDB, seamlessly migrating any legacy
 * plaintext `localStorage.flick_devnet_wallet_v1` keypair on first run (preserving the exact
 * address, funds, and open positions while scrubbing plaintext `localStorage`), or creating a
 * fresh wallet directly inside the vault if none exists.
 */
export async function loadOrCreateVaultSigner(): Promise<VaultSigner> {
  const db = await openVaultDb();
  if (db) {
    try {
      const existing = await idbGet(db, ACTIVE_KEY);
      if (existing && (existing.signingKey || existing.encryptedSeed)) {
        // Ensure no stale plaintext key remains in localStorage from older builds.
        scrubLegacyLocalStorage();
        return signerFromRecord(existing);
      }

      // Check for a legacy plaintext wallet in localStorage and migrate it losslessly.
      let kp: Keypair | null = null;
      let passkeyLinked = false;
      try {
        const raw = window.localStorage.getItem(LEGACY_LOCALSTORAGE_KEY);
        if (raw) {
          const bytes = Uint8Array.from(JSON.parse(raw) as number[]);
          if (bytes.length === 64) {
            kp = Keypair.fromSecretKey(bytes);
            passkeyLinked = readLegacyPasskeyAddress() === kp.publicKey.toBase58();
          }
          zeroize(bytes);
        }
      } catch {
        // Corrupted legacy entry — generate fresh wallet below.
      }

      if (!kp) kp = Keypair.generate();
      try {
        const saved = await persistVaultRecord(db, kp, passkeyLinked);
        if (saved) {
          scrubLegacyLocalStorage();
          requestPersistentStorage();
          return signerFromRecord(saved);
        }
        return memorySignerFromKeypair(kp, passkeyLinked);
      } finally {
        zeroize(kp.secretKey);
      }
    } finally {
      db.close();
    }
  }

  // Fallback when IndexedDB is unavailable (strict Private Browsing / sandboxed iframe):
  // keep ephemeral signer in memory only — never write plaintext secrets to localStorage.
  const fresh = Keypair.generate();
  try {
    return memorySignerFromKeypair(fresh, false);
  } finally {
    zeroize(fresh.secretKey);
  }
}
