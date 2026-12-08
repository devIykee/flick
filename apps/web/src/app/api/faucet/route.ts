import { NextResponse } from "next/server";
import {
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  SystemProgram,
  Transaction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  createMintToInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { DEVNET_USDC_MINT, USDC_PRECISION } from "@flick/sdk";

export const dynamic = "force-dynamic";

const DEFAULT_DEVNET_RPC = "https://api.devnet.solana.com";
/** Devnet gas stipend sent from faucet authority (0.10 SOL covers market creation rent + thousands of swipes). */
const GAS_STIPEND_LAMPORTS = Math.round(0.10 * LAMPORTS_PER_SOL);
/** Minimum SOL kept in the faucet authority so USDC minting still succeeds if SOL runs low. */
const FAUCET_SOL_RESERVE_LAMPORTS = Math.round(0.15 * LAMPORTS_PER_SOL);
/** Default mock USDC minted per onboarding faucet call ($500). */
const DEFAULT_MINT_USDC = 500;
/** Bounded per-IP sliding window to prevent throwaway-keypair SOL drain attacks. */
const RATE_WINDOW_MS = 10 * 60_000;
const RATE_MAX_REQUESTS = 6;
const RATE_MAP_LIMIT = 512;
const ipRequests = new Map<string, number[]>();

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
  if (ipRequests.size > RATE_MAP_LIMIT) {
    for (const [k, times] of ipRequests) {
      const fresh = times.filter((t) => t > cutoff);
      if (fresh.length === 0) ipRequests.delete(k);
      else ipRequests.set(k, fresh);
    }
  }
  const recent = (ipRequests.get(ip) ?? []).filter((t) => t > cutoff);
  if (recent.length >= RATE_MAX_REQUESTS) {
    ipRequests.set(ip, recent);
    return false;
  }
  recent.push(now);
  ipRequests.set(ip, recent);
  return true;
}

/**
 * POST /api/faucet — Funds an auto-generated devnet wallet in one atomic transaction:
 * transfers 0.10 devnet SOL for gas/rent + creates ATA + mints $500 mock USDC (`8Z4XUC...cNiBj`).
 * Falls back to public devnet SOL airdrop if `FAUCET_AUTHORITY_SECRET_KEY` is unset.
 * Body: `{ wallet: string }`
 */
export async function POST(req: Request) {
  const noStore = { headers: { "Cache-Control": "no-store" } };
  try {
    if (!checkRateLimit(clientIp(req))) {
      return NextResponse.json(
        { error: "faucet rate limit reached — wait a few minutes" },
        { status: 429, headers: { "Cache-Control": "no-store", "Retry-After": "600" } }
      );
    }

    const body = (await req.json().catch(() => ({}))) as { wallet?: unknown };
    if (typeof body.wallet !== "string" || !body.wallet.trim()) {
      return NextResponse.json({ error: "wallet required" }, { status: 400, ...noStore });
    }

    let recipient: PublicKey;
    try {
      recipient = new PublicKey(body.wallet.trim());
    } catch {
      return NextResponse.json({ error: "invalid wallet address" }, { status: 400, ...noStore });
    }

    // Public onboarding faucet strictly mints fixed $500 mock USDC (never caller-controlled).
    const amountUsd = DEFAULT_MINT_USDC;
    const rpcUrl = process.env.NEXT_PUBLIC_SOLANA_RPC_URL || DEFAULT_DEVNET_RPC;
    const connection = new Connection(rpcUrl, "confirmed");

    const secretRaw = process.env.FAUCET_AUTHORITY_SECRET_KEY;
    if (!secretRaw) {
      // Fallback when running locally without faucet authority secret configured
      const sig = await connection.requestAirdrop(recipient, LAMPORTS_PER_SOL);
      return NextResponse.json(
        {
          ok: true,
          signature: sig,
          usdcMinted: 0,
          explorerUrl: `https://explorer.solana.com/tx/${sig}?cluster=devnet`,
          note: "Set FAUCET_AUTHORITY_SECRET_KEY to enable instant SOL + mock USDC minting",
        },
        noStore
      );
    }

    const authority = Keypair.fromSecretKey(
      Uint8Array.from(JSON.parse(secretRaw) as number[])
    );
    const recipientAta = getAssociatedTokenAddressSync(DEVNET_USDC_MINT, recipient);

    // On-chain rate-limit guard: prevent draining faucet SOL or minting unbounded USDC.
    const [currentLamports, authorityLamports, currentToken] = await Promise.all([
      connection.getBalance(recipient),
      connection.getBalance(authority.publicKey),
      connection.getTokenAccountBalance(recipientAta).catch(() => null),
    ]);
    const currentUsdc = currentToken ? Number(currentToken.value.amount) / USDC_PRECISION : 0;

    const needsSol =
      currentLamports < Math.round(0.04 * LAMPORTS_PER_SOL) &&
      authorityLamports >= FAUCET_SOL_RESERVE_LAMPORTS;
    const needsUsdc = currentUsdc < 100;

    if (!needsSol && !needsUsdc) {
      return NextResponse.json(
        {
          ok: true,
          alreadyFunded: true,
          solSent: 0,
          usdcMinted: 0,
        },
        noStore
      );
    }

    const tx = new Transaction();
    if (needsSol) {
      tx.add(
        SystemProgram.transfer({
          fromPubkey: authority.publicKey,
          toPubkey: recipient,
          lamports: GAS_STIPEND_LAMPORTS,
        })
      );
    }
    if (needsUsdc) {
      tx.add(
        createAssociatedTokenAccountIdempotentInstruction(
          authority.publicKey,
          recipientAta,
          recipient,
          DEVNET_USDC_MINT
        ),
        createMintToInstruction(
          DEVNET_USDC_MINT,
          recipientAta,
          authority.publicKey,
          BigInt(Math.round(amountUsd * USDC_PRECISION))
        )
      );
    }

    const sig = await sendAndConfirmTransaction(connection, tx, [authority], {
      commitment: "confirmed",
    });

    return NextResponse.json(
      {
        ok: true,
        signature: sig,
        solSent: needsSol ? 0.1 : 0,
        usdcMinted: needsUsdc ? amountUsd : 0,
        explorerUrl: `https://explorer.solana.com/tx/${sig}?cluster=devnet`,
      },
      noStore
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "faucet request failed" },
      { status: 500, ...noStore }
    );
  }
}
