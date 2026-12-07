import { PublicKey } from "@solana/web3.js";
import bs58 from "bs58";
import { NextResponse } from "next/server";
import nacl from "tweetnacl";

import { dbBackfillHandles, dbFetchHandles, dbUpsertHandle, isDbConfigured } from "@/lib/db";
import { fetchHandleRegistry, formatHandleSignMessage, validateHandle } from "@/lib/handles";
import { getConnection } from "@/lib/solana";

export const dynamic = "force-dynamic";

const SIGN_MAX_SKEW_SECS = 300;
const TX_SIG_RE = /^[1-9A-HJ-NP-Za-km-z]{80,96}$/;
const RATE_WINDOW_MS = 60_000;
const RATE_MAX_POSTS = 10;
const RATE_MAP_LIMIT = 512;
const postRateLog = new Map<string, number[]>();
let backfilledOnce = false;

function clientIp(req: Request): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) {
    const first = fwd.split(",")[0]?.trim();
    if (first) return first;
  }
  return req.headers.get("x-real-ip")?.trim() || "unknown";
}

function checkRateLimit(ip: string): boolean {
  const now = Date.now();
  const cutoff = now - RATE_WINDOW_MS;
  if (postRateLog.size > RATE_MAP_LIMIT) {
    for (const [k, times] of postRateLog) {
      const fresh = times.filter((t) => t > cutoff);
      if (fresh.length === 0) postRateLog.delete(k);
      else postRateLog.set(k, fresh);
    }
  }
  const existing = (postRateLog.get(ip) ?? []).filter((t) => t > cutoff);
  if (existing.length >= RATE_MAX_POSTS) {
    postRateLog.set(ip, existing);
    return false;
  }
  existing.push(now);
  postRateLog.set(ip, existing);
  return true;
}

/**
 * `GET /api/handles` — Global unique Flick `@username` registry (`{ byWallet, byHandle, source, updatedAt }`).
 *
 * When Neon Postgres (`DATABASE_URL` / `POSTGRES_URL`) is connected on Vercel:
 * - Reads directly from Postgres (instant, strict SQL `UNIQUE(handle)` constraint).
 * - Automatically backfills any legacy on-chain SPL Memo v1 handles on first boot so existing
 *   handles are never lost.
 * - Falls back seamlessly to Solana SPL Memo v1 reads if Postgres has a transient error.
 *
 * When `DATABASE_URL` is not configured:
 * - Reconstructs deterministically from Solana SPL Memo v1 transactions (with single-tx RPC fallback).
 */
export async function GET(req: Request): Promise<Response> {
  const refresh = new URL(req.url).searchParams.get("refresh") === "1";
  try {
    if (isDbConfigured()) {
      try {
        if (!backfilledOnce) {
          backfilledOnce = true;
          const onChain = await fetchHandleRegistry(getConnection(), false).catch(() => null);
          if (onChain && Object.keys(onChain.byWallet).length > 0) {
            await dbBackfillHandles(onChain.byWallet).catch(() => undefined);
          }
        }
        const { byWallet, byHandle } = await dbFetchHandles();
        return NextResponse.json(
          { byWallet, byHandle, source: "neon", updatedAt: Date.now() },
          {
            headers: {
              "Cache-Control": refresh ? "no-store" : "public, s-maxage=10, stale-while-revalidate=30",
            },
          }
        );
      } catch {
        // Fall through to deterministic Solana SPL Memo v1 registry on transient DB outage.
      }
    }

    const registry = await fetchHandleRegistry(getConnection(), refresh);
    return NextResponse.json(
      { ...registry, source: "solana" },
      {
        headers: {
          "Cache-Control": refresh ? "no-store" : "public, s-maxage=15, stale-while-revalidate=60",
        },
      }
    );
  } catch (err) {
    return NextResponse.json(
      { byWallet: {}, byHandle: {}, updatedAt: Date.now(), error: err instanceof Error ? err.message : "failed" },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
  }
}

/**
 * `POST /api/handles` — Atomically claims or updates a wallet's `@username` in Neon Postgres.
 *
 * Requires an Ed25519 signature over `flick:handle:claim:v1:<handle>:<ts>` signed by `wallet` so
 * no one can ever claim or rename another wallet's username. Enforces database-level `UNIQUE(handle)`
 * and `PRIMARY KEY(wallet)` — making duplicate claims impossible.
 */
export async function POST(req: Request): Promise<Response> {
  const noStore = { headers: { "Cache-Control": "no-store" } };

  if (!isDbConfigured()) {
    return NextResponse.json(
      { ok: false, fallback: "onchain", error: "Neon database not configured" },
      { status: 503, ...noStore }
    );
  }

  if (!checkRateLimit(clientIp(req))) {
    return NextResponse.json(
      { ok: false, error: "too many username requests, wait a minute" },
      { status: 429, headers: { "Cache-Control": "no-store", "Retry-After": "60" } }
    );
  }

  let body: {
    wallet?: unknown;
    handle?: unknown;
    ts?: unknown;
    signature?: unknown;
    txSignature?: unknown;
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ ok: false, error: "invalid JSON" }, { status: 400, ...noStore });
  }

  if (typeof body.wallet !== "string" || typeof body.handle !== "string" || typeof body.signature !== "string") {
    return NextResponse.json({ ok: false, error: "missing required fields" }, { status: 400, ...noStore });
  }

  const ts = Number(body.ts);
  const nowSec = Math.floor(Date.now() / 1000);
  if (!Number.isFinite(ts) || Math.abs(nowSec - ts) > SIGN_MAX_SKEW_SECS) {
    return NextResponse.json({ ok: false, error: "signature expired, try again" }, { status: 400, ...noStore });
  }

  let pubkey: PublicKey;
  try {
    pubkey = new PublicKey(body.wallet);
  } catch {
    return NextResponse.json({ ok: false, error: "invalid wallet address" }, { status: 400, ...noStore });
  }

  const valid = validateHandle(body.handle);
  if (!valid.ok) {
    return NextResponse.json({ ok: false, error: valid.error }, { status: 400, ...noStore });
  }

  let sigBytes: Uint8Array;
  try {
    sigBytes = bs58.decode(body.signature);
  } catch {
    return NextResponse.json({ ok: false, error: "invalid signature encoding" }, { status: 400, ...noStore });
  }
  if (sigBytes.length !== 64) {
    return NextResponse.json({ ok: false, error: "invalid signature length" }, { status: 400, ...noStore });
  }

  const message = formatHandleSignMessage(valid.handle, ts);
  const verified = nacl.sign.detached.verify(
    new TextEncoder().encode(message),
    sigBytes,
    pubkey.toBytes()
  );
  if (!verified) {
    return NextResponse.json({ ok: false, error: "invalid wallet signature" }, { status: 401, ...noStore });
  }

  try {
    const txSig =
      typeof body.txSignature === "string" && TX_SIG_RE.test(body.txSignature) ? body.txSignature : null;
    const res = await dbUpsertHandle(pubkey.toBase58(), valid.handle, txSig);
    if (!res.ok) {
      return NextResponse.json(
        { ok: false, taken: true, error: `@${valid.handle} is already taken` },
        { status: 409, ...noStore }
      );
    }
    return NextResponse.json(
      { ok: true, mode: "neon", wallet: pubkey.toBase58(), handle: res.handle },
      noStore
    );
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "database error" },
      { status: 500, ...noStore }
    );
  }
}
