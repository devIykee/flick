"use client";

import { Keypair } from "@solana/web3.js";
import bs58 from "bs58";

import { saveKeypairToVault } from "./key-vault";

/**
 * Passkey-derived wallet (WebAuthn PRF extension, W3C WebAuthn Level 3 §10.1.4).
 *
 * The authenticator evaluates an HMAC keyed by a secret bound to the passkey over our fixed salt,
 * and returns 32 bytes that are the same every time for that passkey and different for any
 * other. We stretch them with HKDF-SHA-256 (RFC 5869) into an Ed25519 seed. Synced passkeys
 * (iCloud Keychain, Google Password Manager) therefore give the same wallet on every device, and
 * after clearing site data the wallet comes back with one Face ID / Touch ID prompt. Nothing is
 * stored on a server; the derived key is imported directly into a non-extractable WebCrypto
 * Ed25519 CryptoKey in IndexedDB and the temporary seed is immediately zeroized.
 */

/** PRF input. Fixed: changing it would derive different wallets. */
const PRF_SALT = new TextEncoder().encode("flick devnet wallet v1");
const HKDF_INFO = new TextEncoder().encode("flick/solana-ed25519-seed");
/** Which passkey (if any) the stored wallet came from. */
const PASSKEY_STORAGE_KEY = "flick_passkey_v1";
const ONBOARDED_STORAGE_KEY = "flick_onboarded_v1";

/** Stored marker: the current wallet is derived from this passkey. */
export interface PasskeyLink {
  credentialId: string;
  address: string;
}

export class PasskeyUnsupportedError extends Error {
  constructor() {
    super("This device's passkey manager doesn't support wallet derivation (WebAuthn PRF). Use 'Continue without passkey' below, or import a private key.");
  }
}

/**
 * Thrown when `credentials.create()` succeeded on Android/iOS without inline PRF output and the
 * browser blocked the chained `credentials.get()` prompt because user activation was consumed.
 * A single fresh tap calling `walletFromPasskey(credentialId)` completes setup.
 */
export class PasskeyNeedsVerifyError extends Error {
  readonly credentialId: string;
  constructor(credentialId: string) {
    super("Passkey created! Tap 'Finish Passkey Setup' below to unlock your wallet.");
    this.credentialId = credentialId;
  }
}

const b64url = (b: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(b instanceof Uint8Array ? b : new Uint8Array(b))))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

function random(n: number): Uint8Array<ArrayBuffer> {
  return crypto.getRandomValues(new Uint8Array(new ArrayBuffer(n)));
}

/** WebAuthn and PRF need a secure context and a platform that implements them. */
export function passkeysAvailable(): boolean {
  return typeof window !== "undefined" && window.isSecureContext && "PublicKeyCredential" in window;
}

async function seedFromPrf(prf: ArrayBuffer): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", prf, "HKDF", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: PRF_SALT, info: HKDF_INFO }, key, 256);
  return new Uint8Array(bits);
}

function prfFirst(cred: PublicKeyCredential): ArrayBuffer | null {
  const ext = cred.getClientExtensionResults() as { prf?: { results?: { first?: BufferSource } } };
  const first = ext.prf?.results?.first;
  if (!first) return null;
  return first instanceof ArrayBuffer ? first : (first.buffer.slice(first.byteOffset, first.byteOffset + first.byteLength) as ArrayBuffer);
}

/**
 * Signs in with an existing passkey (any synced to this device; the OS shows a picker) and
 * returns the wallet it derives.
 */
export async function walletFromPasskey(credentialId?: string): Promise<{ keypair: Keypair; credentialId: string }> {
  if (!passkeysAvailable()) throw new PasskeyUnsupportedError();
  const cred = (await navigator.credentials.get({
    publicKey: {
      challenge: random(32),
      rpId: window.location.hostname,
      userVerification: "required",
      allowCredentials: credentialId
        ? [
            {
              type: "public-key",
              id: (() => {
                const b64 = credentialId.replace(/-/g, "+").replace(/_/g, "/");
                const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
                return Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
              })(),
            },
          ]
        : [],
      extensions: { prf: { eval: { first: PRF_SALT } } } as AuthenticationExtensionsClientInputs,
    },
  })) as PublicKeyCredential | null;
  if (!cred) throw new Error("passkey sign-in cancelled");
  const prf = prfFirst(cred);
  if (!prf) throw new PasskeyUnsupportedError();
  return { keypair: Keypair.fromSeed(await seedFromPrf(prf)), credentialId: b64url(cred.rawId) };
}

/**
 * Creates a new passkey for this site and returns the wallet it derives. Some platforms (iOS and
 * Android Chrome with Google Password Manager) only report PRF support at creation and require a
 * follow-up `credentials.get()` call — if the browser blocks the chained prompt, we throw
 * `PasskeyNeedsVerifyError(id)` so the user can finish with one fresh tap.
 */
export async function createPasskeyWallet(): Promise<{ keypair: Keypair; credentialId: string }> {
  if (!passkeysAvailable()) throw new PasskeyUnsupportedError();
  const cred = (await navigator.credentials.create({
    publicKey: {
      challenge: random(32),
      rp: { name: "flick", id: window.location.hostname },
      user: { id: random(16), name: `flick wallet ${new Date().toISOString().slice(0, 10)}`, displayName: "flick wallet" },
      pubKeyCredParams: [
        { type: "public-key", alg: -7 },
        { type: "public-key", alg: -257 },
      ],
      authenticatorSelection: { residentKey: "required", userVerification: "required" },
      extensions: { prf: { eval: { first: PRF_SALT } } } as AuthenticationExtensionsClientInputs,
    },
  })) as PublicKeyCredential | null;
  if (!cred) throw new Error("passkey creation cancelled");
  const id = b64url(cred.rawId);
  const prf = prfFirst(cred);
  if (prf) return { keypair: Keypair.fromSeed(await seedFromPrf(prf)), credentialId: id };
  const ext = cred.getClientExtensionResults() as { prf?: { enabled?: boolean } };
  if (ext.prf?.enabled === false) throw new PasskeyUnsupportedError();
  try {
    return await walletFromPasskey(id);
  } catch (err) {
    if (err instanceof PasskeyUnsupportedError) throw err;
    // Android Chrome / Safari often block a second WebAuthn prompt in the same tap gesture.
    throw new PasskeyNeedsVerifyError(id);
  }
}

/** Parses a Solana private key exported from Flick, Solflare, or Phantom (base58 or JSON byte array). */
export function parsePrivateKey(raw: string): Keypair {
  const trimmed = raw.trim();
  if (!trimmed) throw new Error("Paste your private key first.");
  if (trimmed.startsWith("[")) {
    let arr: unknown;
    try {
      arr = JSON.parse(trimmed);
    } catch {
      throw new Error("Invalid JSON private key.");
    }
    if (!Array.isArray(arr) || !arr.every((n) => typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= 255)) {
      throw new Error("Invalid private key byte array.");
    }
    const bytes = Uint8Array.from(arr as number[]);
    if (bytes.length === 64) return Keypair.fromSecretKey(bytes);
    if (bytes.length === 32) return Keypair.fromSeed(bytes);
    throw new Error("Private key must be 32 or 64 bytes.");
  }
  let bytes: Uint8Array;
  try {
    bytes = bs58.decode(trimmed);
  } catch {
    throw new Error("Invalid base58 private key.");
  }
  if (bytes.length === 64) return Keypair.fromSecretKey(bytes);
  if (bytes.length === 32) return Keypair.fromSeed(bytes);
  throw new Error("Invalid private key length.");
}

/** The passkey the current wallet was derived from, or null for a browser-only wallet. */
export function currentPasskeyLink(): PasskeyLink | null {
  try {
    const raw = window.localStorage.getItem(PASSKEY_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as PasskeyLink) : null;
  } catch {
    return null;
  }
}

/**
 * Saves `keypair` into the non-extractable IndexedDB key vault (never plaintext `localStorage`),
 * records the passkey metadata, zeroizes the temporary secret bytes, and reloads.
 */
export async function adoptWallet(keypair: Keypair, credentialId: string, markOnboarded = false): Promise<boolean> {
  const address = keypair.publicKey.toBase58();
  try {
    const saved = await saveKeypairToVault(keypair, { passkeyLinked: true });
    if (!saved) return false;
    const link: PasskeyLink = { credentialId, address };
    window.localStorage.setItem(PASSKEY_STORAGE_KEY, JSON.stringify(link));
    if (markOnboarded) window.localStorage.setItem(ONBOARDED_STORAGE_KEY, "1");
  } catch {
    return false;
  } finally {
    keypair.secretKey.fill(0);
  }
  window.location.reload();
  return true;
}

/** Restores a previous account into the non-extractable IndexedDB vault and reloads into the app. */
export async function adoptImportedWallet(keypair: Keypair): Promise<boolean> {
  try {
    const saved = await saveKeypairToVault(keypair, { passkeyLinked: false });
    if (!saved) return false;
    window.localStorage.removeItem(PASSKEY_STORAGE_KEY);
    window.localStorage.setItem(ONBOARDED_STORAGE_KEY, "1");
  } catch {
    return false;
  } finally {
    keypair.secretKey.fill(0);
  }
  window.location.reload();
  return true;
}
