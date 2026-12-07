import "server-only";

/**
 * Real-world questions from Polymarket's public Gamma API (https://gamma-api.polymarket.com, no
 * key): weather, culture, tech, science, economy, politics and more. The keeper mirrors liquid,
 * contested yes/no markets that end within ~10 days as pm-AMM markets on devnet, opening at
 * Polymarket's price; they settle when Polymarket resolves (`outcomePrices` ["1","0"] or
 * ["0","1"] on a closed market). Cards credit Polymarket and show its live odds.
 *
 * Panta (docs.panta.market) is the second planned source: same flow, behind `PANTA_API_KEY`.
 */

const GAMMA = "https://gamma-api.polymarket.com";

/** Market ids for mirrored markets: `MIRROR_MARKET_ID_BASE + polymarket id` (ids are ~1e6). */
export const MIRROR_MARKET_ID_BASE = 9_000_000_000;
const MIRROR_SPAN = 1_000_000_000n;

/** Polymarket tag → the category flick shows. Sports matches come from TheSportsDB instead. */
export const MIRROR_CATEGORIES: { tag: string; label: string }[] = [
  { tag: "weather", label: "weather" },
  { tag: "pop-culture", label: "culture" },
  { tag: "tech", label: "tech" },
  { tag: "science", label: "science" },
  { tag: "economy", label: "economy" },
  { tag: "politics", label: "politics" },
  { tag: "nfl", label: "nfl" },
  { tag: "tennis", label: "tennis" },
];

/** A Polymarket market worth mirroring, or one already mirrored. */
export interface ExternalMarket {
  source: "polymarket";
  id: string;
  question: string;
  category: string;
  /** Polymarket's YES price now, 0..1. */
  yes: number;
  /** Polymarket end date, Unix seconds. */
  endTs: number;
  image: string | null;
  url: string;
  closed: boolean;
  /** Set once Polymarket has settled it. */
  winner: "yes" | "no" | null;
}

interface GammaMarket {
  id: string;
  question: string;
  outcomes: string;
  outcomePrices: string;
  endDate: string | null;
  image?: string | null;
  slug: string;
  closed?: boolean;
  active?: boolean;
  volume24hr?: number;
  events?: { slug: string }[];
}

function parse(m: GammaMarket, category: string, eventSlug?: string): ExternalMarket | null {
  let outcomes: string[];
  let prices: number[];
  try {
    outcomes = JSON.parse(m.outcomes) as string[];
    prices = (JSON.parse(m.outcomePrices) as string[]).map(Number);
  } catch {
    return null;
  }
  if (outcomes.length !== 2 || outcomes[0] !== "Yes" || outcomes[1] !== "No" || !Number.isFinite(prices[0])) return null;
  const endTs = m.endDate ? Math.floor(Date.parse(m.endDate) / 1000) : NaN;
  if (!Number.isFinite(endTs)) return null;
  const closed = Boolean(m.closed);
  const yes = prices[0]!;
  return {
    source: "polymarket",
    id: m.id,
    question: m.question,
    category,
    yes,
    endTs,
    image: m.image ?? null,
    url: `https://polymarket.com/event/${eventSlug ?? m.events?.[0]?.slug ?? m.slug}`,
    closed,
    winner: closed && (yes === 1 || yes === 0) ? (yes === 1 ? "yes" : "no") : null,
  };
}

/**
 * Markets worth mirroring now: for each category, the busiest open events, and from each event
 * the yes/no market closest to 50% that ends between 2 hours and 10 days from now.
 */
export async function mirrorCandidates(nowSecs: number): Promise<ExternalMarket[]> {
  const out: ExternalMarket[] = [];
  await Promise.all(
    MIRROR_CATEGORIES.map(async ({ tag, label }) => {
      try {
        const res = await fetch(
          `${GAMMA}/events?active=true&closed=false&limit=6&order=volume24hr&ascending=false&tag_slug=${tag}`,
          { next: { revalidate: 600 } }
        );
        if (!res.ok) return;
        const events = (await res.json()) as { slug: string; markets?: GammaMarket[] }[];
        for (const e of events) {
          const best = (e.markets ?? [])
            .map((m) => parse(m, label, e.slug))
            .filter((m): m is ExternalMarket => m !== null && !m.closed)
            .filter((m) => m.endTs - nowSecs >= 2 * 3600 && m.endTs - nowSecs <= 10 * 86_400 && m.yes > 0.05 && m.yes < 0.95)
            .sort((a, b) => Math.abs(a.yes - 0.5) - Math.abs(b.yes - 0.5))[0];
          if (best) out.push(best);
        }
      } catch {
        // A category that fails to load just contributes nothing this round.
      }
    })
  );
  return out;
}

/** One market's current state (price, closed, result) by Polymarket id. */
export async function lookupExternal(id: string, category: string): Promise<ExternalMarket | null> {
  try {
    const res = await fetch(`${GAMMA}/markets/${id}`, { next: { revalidate: 60 } });
    if (!res.ok) return null;
    return parse((await res.json()) as GammaMarket, category);
  } catch {
    return null;
  }
}

/** The Polymarket id behind a pm-AMM market id, or null when it is not a mirrored market. */
export function mirrorSourceId(marketId: bigint): string | null {
  const base = BigInt(MIRROR_MARKET_ID_BASE);
  return marketId > base && marketId < base + MIRROR_SPAN ? (marketId - base).toString() : null;
}

/** Category of a mirrored market, kept in its on-chain name after a "·": "question · weather". */
export function splitMirrorName(name: string): { question: string; category: string } {
  const i = name.lastIndexOf(" · ");
  return i === -1 ? { question: name, category: "world" } : { question: name.slice(0, i), category: name.slice(i + 3) };
}

/** On-chain name for a mirror: the question, trimmed to fit, plus its category. */
export function mirrorName(m: ExternalMarket): string {
  const suffix = ` · ${m.category}`;
  const room = 64 - Buffer.byteLength(suffix);
  let q = m.question;
  while (Buffer.byteLength(q) > room) q = `${q.slice(0, -2)}…`;
  return `${q}${suffix}`;
}
