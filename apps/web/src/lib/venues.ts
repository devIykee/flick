import "server-only";

import { pantaCatalog, pantaPrice } from "./external-markets";

/**
 * Odds for the same question on other prediction venues, and the price gaps between them.
 *
 * - Polymarket: public Gamma API (no key). Mirrored markets are looked up by id; sports matches
 *   by `public-search` ("Will HOME win on YYYY-MM-DD?").
 * - World (world.xyz): `api.world.xyz`, `x-api-key` = `WORLD_API_KEY` (request form, 2–5 days).
 * - Panta (panta.market): `live-api.panta.market/api/v1`, `X-Api-Key` = `PANTA_API_KEY`
 *   (self-serve). Its terms require "Powered by Panta" wherever its data shows.
 *
 * Matching across venues is by text (normalized token overlap), so a gap can also come from two
 * questions that only look alike; the card shows each venue's wording-independent price and
 * links to it, and the size sheet says "price gap", not "risk-free".
 */

const GAMMA = "https://gamma-api.polymarket.com";
const WORLD = "https://api.world.xyz/api/v1";

export type Venue = "flick" | "polymarket" | "world" | "panta";

/** A venue's price for YES on the question, 0..1. */
export interface VenueQuote {
  venue: Venue;
  yes: number;
  url: string;
}

/** Buy YES on one venue and NO on another for less than $1 in total: the gap per $1 of payout. */
export interface PriceGap {
  buyYesOn: Venue;
  yesPrice: number;
  buyNoOn: Venue;
  noPrice: number;
  /** 1 − (yes + no): what both sides pay out minus what they cost, before fees. */
  edge: number;
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9 ]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 2 && !["will", "the", "win", "beat", "above", "below", "by", "utc"].includes(w));

/** Share of the shorter question's words that the other contains (0..1). */
export function overlap(a: string, b: string): number {
  const A = new Set(norm(a));
  const B = new Set(norm(b));
  if (A.size === 0 || B.size === 0) return 0;
  let hit = 0;
  for (const w of A) if (B.has(w)) hit++;
  return hit / Math.min(A.size, B.size);
}

/** Polymarket's price for a sports match "will HOME beat AWAY?" (home-win market on the match date). */
export async function polymarketHomeWin(home: string, away: string, kickoffTs: number): Promise<VenueQuote | null> {
  try {
    const q = encodeURIComponent(`${home} ${away}`);
    const res = await fetch(`${GAMMA}/public-search?q=${q}&limit_per_type=6&events_status=active`, { next: { revalidate: 300 } });
    if (!res.ok) return null;
    const body = (await res.json()) as {
      events?: { slug: string; closed?: boolean; markets?: { question: string; outcomePrices: string; closed?: boolean }[] }[];
    };
    const date = new Date(kickoffTs * 1000).toISOString().slice(0, 10);
    for (const e of body.events ?? []) {
      if (e.closed) continue;
      const m = (e.markets ?? []).find(
        (mk) => !mk.closed && mk.question.includes(date) && overlap(mk.question, `will ${home} win`) >= 0.99
      );
      if (!m) continue;
      const yes = Number((JSON.parse(m.outcomePrices) as string[])[0]);
      if (Number.isFinite(yes) && yes > 0 && yes < 1) return { venue: "polymarket", yes, url: `https://polymarket.com/event/${e.slug}` };
    }
  } catch {
    // No quote from this venue.
  }
  return null;
}

interface WorldEvent {
  title: string;
  ticker: string;
  markets?: { title?: string; yesSubTitle?: string; yesBid?: string | number | null; yesAsk?: string | number | null }[];
}

/** Logged once per server instance: the response shape World actually returns. */
let loggedWorldShape = false;

async function worldEvents(): Promise<WorldEvent[]> {
  const key = process.env.WORLD_API_KEY;
  if (!key) return [];
  try {
    const q = new URLSearchParams({ status: "active", withNestedMarkets: "true", sortBy: "volume24h", limit: "200" });
    const res = await fetch(`${WORLD}/events?${q.toString()}`, { headers: { "x-api-key": key }, next: { revalidate: 300 } });
    // Runtime-log diagnostics (status and field names only, never the key or values).
    if (!res.ok) {
      console.warn(`world ${res.status} /events`);
      return [];
    }
    const body = (await res.json()) as { events?: WorldEvent[] } & Record<string, unknown>;
    const events = body.events ?? [];
    if (!loggedWorldShape) {
      loggedWorldShape = true;
      const m = events.find((e) => (e.markets?.length ?? 0) > 0)?.markets?.[0];
      console.warn(
        `world events: ${events.length}; body keys ${Object.keys(body).join(",")}; market keys ${m ? Object.keys(m).join(",") : "none"}`
      );
    }
    return events;
  } catch (err) {
    console.warn(`world request failed: ${err instanceof Error ? err.message : "error"}`);
    return [];
  }
}

/**
 * World's price for the question, from the best text match (≥ 70% word overlap). A match is one
 * event holding one market per outcome (home, draw, away), so for a sports question pass the
 * home team: only the market whose YES side names it counts, never a draw or the away side.
 */
export async function worldQuote(question: string, homeTeam?: string): Promise<VenueQuote | null> {
  const events = await worldEvents();
  const home = homeTeam ? norm(homeTeam) : null;
  let best: { score: number; yes: number } | null = null;
  for (const e of events) {
    for (const m of e.markets ?? []) {
      if (home) {
        const side = norm(`${m.yesSubTitle ?? ""} ${m.title ?? ""}`);
        if (side.some((w) => w === "draw" || w === "tie") || !home.every((w) => side.includes(w))) continue;
      }
      const score = overlap(question, `${e.title} ${m.title ?? ""} ${m.yesSubTitle ?? ""}`);
      const bid = Number(m.yesBid);
      const ask = Number(m.yesAsk);
      if (score < 0.7 || !Number.isFinite(bid) || !Number.isFinite(ask) || ask <= 0) continue;
      const mid = (bid + ask) / 2;
      const yes = mid > 1 ? mid / 100 : mid;
      if (!best || score > best.score) best = { score, yes };
    }
  }
  return best && best.yes > 0 && best.yes < 1 ? { venue: "world", yes: best.yes, url: "https://world.xyz" } : null;
}

/** Panta's price for the question: best title match in its catalog, priced from the detail. */
export async function pantaQuote(question: string): Promise<VenueQuote | null> {
  if (!process.env.PANTA_API_KEY) return null;
  const match = (await pantaCatalog())
    .map((m) => ({ m, score: overlap(question, m.title) }))
    .filter((x) => x.score >= 0.7)
    .sort((a, b) => b.score - a.score)[0];
  if (!match) return null;
  const yes = await pantaPrice(match.m.marketId);
  return yes === null ? null : { venue: "panta", yes, url: "https://panta.market" };
}

/**
 * The widest gap among the quotes: buy YES where it is cheapest and NO where it is cheapest
 * (NO = 1 − YES). Reported only from 3 points, since mid prices ignore spreads and fees (2% on
 * flick's pm-AMM, ~2% on Panta).
 */
export function bestGap(quotes: readonly VenueQuote[]): PriceGap | null {
  if (quotes.length < 2) return null;
  const cheapYes = [...quotes].sort((a, b) => a.yes - b.yes)[0]!;
  const cheapNo = [...quotes].sort((a, b) => b.yes - a.yes)[0]!;
  if (cheapYes.venue === cheapNo.venue) return null;
  const edge = 1 - (cheapYes.yes + (1 - cheapNo.yes));
  return edge >= 0.03
    ? { buyYesOn: cheapYes.venue, yesPrice: cheapYes.yes, buyNoOn: cheapNo.venue, noPrice: 1 - cheapNo.yes, edge }
    : null;
}
