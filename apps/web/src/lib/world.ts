import "server-only";

/**
 * World (world.xyz), the Solana prediction market and a judging partner of the hackathon. Its
 * Metadata API (https://docs.world.xyz) lists events and markets with live YES bid / ask, volume
 * and Chainlink-resolved results. Every request needs an `x-api-key` (requested through World's
 * form, 2–5 days), so this is inert until `WORLD_API_KEY` is set.
 *
 * Flick uses it read-only: World's odds for the same match are shown on a sports card next to the
 * pm-AMM price, as a second opinion from a deeper market. Trading on World is mainnet with CASH
 * and requires geo-blocking (https://docs.world.xyz/countries.md), so Flick links out instead of
 * routing orders. Unverified against live responses until a key is issued: fields follow the
 * documented schema of `GET /api/v1/events?withNestedMarkets=true`.
 */

const BASE = "https://api.world.xyz/api/v1";

interface WorldMarket {
  ticker: string;
  title?: string;
  subtitle?: string;
  yesSubTitle?: string;
  yesBid?: string | number | null;
  yesAsk?: string | number | null;
  status?: string;
}

interface WorldEvent {
  ticker: string;
  title: string;
  subtitle?: string;
  markets?: WorldMarket[];
}

const norm = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9 ]/g, "");

async function activeSportsEvents(): Promise<WorldEvent[]> {
  const key = process.env.WORLD_API_KEY;
  if (!key) return [];
  try {
    const q = new URLSearchParams({ category: "sports", status: "active", withNestedMarkets: "true", sortBy: "volume24h", limit: "200" });
    const res = await fetch(`${BASE}/events?${q.toString()}`, { headers: { "x-api-key": key }, next: { revalidate: 300 } });
    if (!res.ok) return [];
    const body = (await res.json()) as { events?: WorldEvent[] };
    return body.events ?? [];
  } catch {
    return [];
  }
}

/**
 * World's probability that `home` beats `away`, or null when World has no matching market (or no
 * key). Matches an event whose title names both teams, then the market whose title or YES label
 * names the home team; the price is the YES bid / ask midpoint.
 */
export async function worldHomeWinOdds(home: string, away: string): Promise<{ yes: number; url: string } | null> {
  const events = await activeSportsEvents();
  const h = norm(home).trim();
  const a = norm(away).trim();
  if (h.length < 2 || a.length < 2) return null;
  const event = events.find((e) => {
    const t = norm(`${e.title} ${e.subtitle ?? ""}`);
    return t.includes(h) && t.includes(a);
  });
  if (!event) return null;
  const market = (event.markets ?? []).find((m) => norm(`${m.title ?? ""} ${m.yesSubTitle ?? ""} ${m.subtitle ?? ""}`).includes(h));
  const bid = Number(market?.yesBid);
  const ask = Number(market?.yesAsk);
  if (!market || !Number.isFinite(bid) || !Number.isFinite(ask) || ask <= 0) return null;
  // Documented prices are probability strings in [0, 1]; guard against cents just in case.
  const mid = (bid + ask) / 2;
  const yes = mid > 1 ? mid / 100 : mid;
  return yes > 0 && yes < 1 ? { yes, url: "https://world.xyz" } : null;
}
