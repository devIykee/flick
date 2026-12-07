import { NextResponse } from "next/server";

import { fetchHandleRegistry } from "@/lib/handles";
import { getConnection } from "@/lib/solana";

export const dynamic = "force-dynamic";

/**
 * `GET /api/handles` — Global on-chain Flick username registry (`{ byWallet, byHandle, updatedAt }`).
 * Reconstructed from wallet-signed SPL Memo v1 transactions referencing `HANDLES_INDEX_KEY`.
 * Pass `?refresh=1` immediately after claiming a handle to bypass the 30 s server cache.
 */
export async function GET(req: Request): Promise<Response> {
  const refresh = new URL(req.url).searchParams.get("refresh") === "1";
  try {
    const registry = await fetchHandleRegistry(getConnection(), refresh);
    return NextResponse.json(registry, {
      headers: {
        "Cache-Control": refresh ? "no-store" : "public, s-maxage=15, stale-while-revalidate=60",
      },
    });
  } catch (err) {
    return NextResponse.json(
      { byWallet: {}, byHandle: {}, updatedAt: Date.now(), error: err instanceof Error ? err.message : "failed" },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
  }
}
