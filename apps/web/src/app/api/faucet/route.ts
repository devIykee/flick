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

const DEFAULT_DEVNET_RPC = "https://api.devnet.solana.com";
/** Devnet gas stipend sent from faucet authority (0.10 SOL covers market creation rent + thousands of swipes). */
const GAS_STIPEND_LAMPORTS = Math.round(0.10 * LAMPORTS_PER_SOL);
/** Default mock USDC minted per onboarding faucet call ($500). */
const DEFAULT_MINT_USDC = 500;

/**
 * POST /api/faucet — Funds an auto-generated devnet wallet in one atomic transaction:
 * transfers 0.10 devnet SOL for gas/rent + creates ATA + mints $500 mock USDC (`8Z4XUC...cNiBj`).
 * Falls back to public devnet SOL airdrop if `FAUCET_AUTHORITY_SECRET_KEY` is unset.
 * Body: `{ wallet: string, amountUsd?: number }`
 */
export async function POST(req: Request) {
  try {
    const body = (await req.json().catch(() => ({}))) as { wallet?: unknown };
    if (typeof body.wallet !== "string" || !body.wallet.trim()) {
      return NextResponse.json({ error: "wallet required" }, { status: 400 });
    }

    let recipient: PublicKey;
    try {
      recipient = new PublicKey(body.wallet.trim());
    } catch {
      return NextResponse.json({ error: "invalid wallet address" }, { status: 400 });
    }

    // Public onboarding faucet strictly mints fixed $500 mock USDC (never caller-controlled).
    const amountUsd = DEFAULT_MINT_USDC;
    const rpcUrl = process.env.NEXT_PUBLIC_SOLANA_RPC_URL || DEFAULT_DEVNET_RPC;
    const connection = new Connection(rpcUrl, "confirmed");

    const secretRaw = process.env.FAUCET_AUTHORITY_SECRET_KEY;
    if (!secretRaw) {
      // Fallback when running locally without faucet authority secret configured
      const sig = await connection.requestAirdrop(recipient, LAMPORTS_PER_SOL);
      return NextResponse.json({
        ok: true,
        signature: sig,
        usdcMinted: 0,
        explorerUrl: `https://explorer.solana.com/tx/${sig}?cluster=devnet`,
        note: "Set FAUCET_AUTHORITY_SECRET_KEY to enable instant SOL + mock USDC minting",
      });
    }

    const authority = Keypair.fromSecretKey(
      Uint8Array.from(JSON.parse(secretRaw) as number[])
    );
    const recipientAta = getAssociatedTokenAddressSync(DEVNET_USDC_MINT, recipient);

    // On-chain rate-limit guard: prevent draining faucet SOL or minting unbounded USDC.
    const currentLamports = await connection.getBalance(recipient);
    const currentToken = await connection.getTokenAccountBalance(recipientAta).catch(() => null);
    const currentUsdc = currentToken ? Number(currentToken.value.amount) / USDC_PRECISION : 0;

    const needsSol = currentLamports < Math.round(0.04 * LAMPORTS_PER_SOL);
    const needsUsdc = currentUsdc < 100;

    if (!needsSol && !needsUsdc) {
      return NextResponse.json({
        ok: true,
        alreadyFunded: true,
        solSent: 0,
        usdcMinted: 0,
      });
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

    return NextResponse.json({
      ok: true,
      signature: sig,
      solSent: needsSol ? 0.1 : 0,
      usdcMinted: needsUsdc ? amountUsd : 0,
      explorerUrl: `https://explorer.solana.com/tx/${sig}?cluster=devnet`,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "faucet request failed" },
      { status: 500 }
    );
  }
}
