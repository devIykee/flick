import { NextResponse } from "next/server";

import { ASSET_SYMBOLS, type AssetSymbol } from "@/lib/assets";
import { proposeTerms } from "@/lib/market-admin";

export const dynamic = "force-dynamic";

const SYMBOLS = new Set<string>(ASSET_SYMBOLS);

/**
 * Public read-only preview of Black-Scholes opening terms for a Mode A Pyth price-target market:
 * `GET /api/propose-terms?symbol=SOL&expiryTs=<unix>&strikeUsd=<optional>`
 */
export async function GET(req: Request): Promise<Response> {
  const { searchParams } = new URL(req.url);
  const symbol = searchParams.get("symbol")?.toUpperCase() ?? "";
  const expiryTs = Number(searchParams.get("expiryTs"));
  const strikeParam = searchParams.get("strikeUsd");
  const strikeUsd = strikeParam !== null && strikeParam !== "" ? Number(strikeParam) : undefined;

  if (!SYMBOLS.has(symbol)) {
    return NextResponse.json({ error: "unknown asset" }, { status: 400 });
  }
  const nowSec = Math.floor(Date.now() / 1000);
  if (!Number.isFinite(expiryTs) || expiryTs < nowSec + 60 || expiryTs > nowSec + 365 * 86_400) {
    return NextResponse.json(
      { error: "expiryTs must be between 1 minute and 365 days in the future" },
      { status: 400 }
    );
  }
  if (strikeUsd !== undefined && (!Number.isFinite(strikeUsd) || strikeUsd <= 0)) {
    return NextResponse.json({ error: "invalid strikeUsd" }, { status: 400 });
  }

  try {
    const terms = await proposeTerms(symbol as AssetSymbol, Math.floor(expiryTs), strikeUsd);
    return NextResponse.json({ ok: true, terms }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "failed to propose terms" },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }
}
