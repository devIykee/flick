import { NextResponse } from "next/server";
import { Connection, LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";

const DEFAULT_DEVNET_RPC = "https://api.devnet.solana.com";

/**
 * POST /api/faucet — One-tap devnet faucet for onboarding ("get devnet funds").
 * Requests a 1 SOL devnet airdrop for the connected wallet so it can pay tx fees.
 * Body: `{ wallet: string }`
 */
export async function POST(req: Request) {
  try {
    const body = (await req.json()) as { wallet?: string };
    if (!body.wallet) {
      return NextResponse.json({ error: "wallet required" }, { status: 400 });
    }

    const pubkey = new PublicKey(body.wallet);
    const rpcUrl = process.env.NEXT_PUBLIC_SOLANA_RPC_URL || DEFAULT_DEVNET_RPC;
    const connection = new Connection(rpcUrl, "confirmed");

    const sig = await connection.requestAirdrop(pubkey, LAMPORTS_PER_SOL);
    return NextResponse.json({
      ok: true,
      solAirdropSignature: sig,
      explorerUrl: `https://explorer.solana.com/tx/${sig}?cluster=devnet`,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "faucet request failed" },
      { status: 500 }
    );
  }
}
