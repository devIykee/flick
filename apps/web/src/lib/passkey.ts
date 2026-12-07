"use client";

import { Keypair } from "@solana/web3.js";

/**
 * Passkey-derived wallet (WebAuthn PRF extension, W3C WebAuthn Level 3 §10.1.4).
 *
 * The authenticator evaluates an HMAC keyed by a secret bound to the passkey over our fixed salt,
 * and returns 32 bytes that are the same every time for that passkey and different for any
 * other. We stretch them with HKDF-SHA-256 (RFC 5869) into an Ed25519 seed. Synced passkeys
 * (iCloud Keychain, Google Password Manager) therefore give the same wallet on every device, and
 * after clearing site data the wallet comes back with one Face ID / Touch ID prompt. Nothing is
 * stored on a server; the derived key never leaves the browser.
 */

/** PRF input. Fixed: changing it would derive different wallets. */
const PRF_SALT = new TextEncoder().encode("flick devnet wallet v1");
const HKDF_INFO = new TextEncoder().encode("flick/solana-ed25519-seed");
/** Same key `components/WalletProvider.tsx` loads the embedded wallet from. */
const WALLET_STORAGE_KEY = "flick_devnet_wallet_v1";
/** Which passkey (if any) the stored wallet came from. */
const PASSKEY_STORAGE_KEY = "flick_passkey_v1";

/** Stored marker: the current wallet is derived from this passkey. */
export interface PasskeyLink {
  credentialId: string;
  address: string;
}

export class PasskeyUnsupportedError extends Error {
  constructor() {
    super("this browser can't derive a wallet from a passkey. use safari 18 / ios 18, chrome 116+, or android.");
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
 * Creates a new passkey for this site and returns the wallet it derives. Some platforms (iOS)
 * only report PRF support at creation, so the secret comes from an immediate sign-in with it.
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
  return walletFromPasskey(id);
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
 * Makes `keypair` the app's wallet and reloads, so the wallet provider starts from it. Returns
 * false when storage is blocked (private browsing): the wallet cannot be switched then.
 */
export function adoptWallet(keypair: Keypair, credentialId: string): boolean {
  try {
    window.localStorage.setItem(WALLET_STORAGE_KEY, JSON.stringify(Array.from(keypair.secretKey)));
    const link: PasskeyLink = { credentialId, address: keypair.publicKey.toBase58() };
    window.localStorage.setItem(PASSKEY_STORAGE_KEY, JSON.stringify(link));
  } catch {
    return false;
  }
  window.location.reload();
  return true;
}
