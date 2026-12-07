import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/** One point of a market's YES price history: Unix seconds and price 0..1. */
export type HistoryPoint = [number, number];

const CACHE_MS = 60_000;
const cache = new Map<string, { at: number; body: HistoryPoint[] }>();

/**
 * GET /api/history?token=<polymarket CLOB token id> — the last week of a mirrored question's YES
 * price on Polymarket, hourly, from its public CLOB API (no key). The id must be all digits, so
 * nothing from the caller reaches the upstream URL unchecked. 60 s shared cache.
 */
export async function GET(req: Request): Promise<Response> {
  const noStore = { headers: { "Cache-Control": "no-store" } };
  const token = new URL(req.url).searchParams.get("token") ?? "";
  if (!/^\d{10,90}$/.test(token)) {
    return NextResponse.json({ error: "token must be a polymarket token id" }, { status: 400, ...noStore });
  }
  const hit = cache.get(token);
  if (hit && Date.now() - hit.at < CACHE_MS) return NextResponse.json(hit.body, noStore);
  try {
    const res = await fetch(`https://clob.polymarket.com/prices-history?market=${token}&interval=1w&fidelity=60`, { cache: "no-store" });
    if (!res.ok) throw new Error(`polymarket ${res.status}`);
    const body = (((await res.json()) as { history?: { t: number; p: number }[] }).history ?? [])
      .filter((h) => Number.isFinite(h.t) && Number.isFinite(h.p))
      .map((h) => [h.t, h.p] as HistoryPoint);
    if (cache.size > 500) cache.clear();
    cache.set(token, { at: Date.now(), body });
    return NextResponse.json(body, noStore);
  } catch {
    return hit
      ? NextResponse.json(hit.body, noStore)
      : NextResponse.json({ error: "history unavailable" }, { status: 502, ...noStore });
  }
}
