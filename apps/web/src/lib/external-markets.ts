import "server-only";

/**
 * Real-world questions from Polymarket's public Gamma API (https://gamma-api.polymarket.com, no
 * key): weather, culture, tech, science, economy, politics and more. The keeper mirrors liquid,
 * contested yes/no markets that end within ~10 days as pm-AMM markets on devnet, opening at
 * Polymarket's price; they settle when Polymarket resolves (`outcomePrices` ["1","0"] or
 * ["0","1"] on a closed market). Cards credit Polymarket and show its live odds.
 *
 * Panta (docs.panta.market) is the second source, behind `PANTA_API_KEY`: open markets from its
 * catalog, priced from each market's detail, settled from its resolution summary's `outcome`.
 * Panta market ids are base58 addresses, too long for the 64-byte on-chain name, so a Panta
 * mirror's pm-AMM id is `PANTA_MARKET_ID_BASE + fnv1a(marketId) % 1e9` and the keeper finds the
 * source again by matching that hash in Panta's catalog.
 */

const GAMMA = "https://gamma-api.polymarket.com";
const PANTA = "https://live-api.panta.market/api/v1";

/** Where a mirrored question comes from. */
export type ExternalSource = "polymarket" | "panta";

/** Market ids for mirrored markets: `MIRROR_MARKET_ID_BASE + polymarket id` (ids are ~1e6). */
export const MIRROR_MARKET_ID_BASE = 9_000_000_000;
const MIRROR_SPAN = 1_000_000_000n;
/** Market ids for Panta mirrors: `PANTA_MARKET_ID_BASE + fnv1a(panta marketId) % 1e9`. */
export const PANTA_MARKET_ID_BASE = 8_000_000_000;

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

/** A market worth mirroring, or one already mirrored. */
export interface ExternalMarket {
  source: ExternalSource;
  /** Polymarket's numeric id, or Panta's base58 market id. */
  id: string;
  question: string;
  category: string;
  /** The source's YES price now, 0..1. */
  yes: number;
  /** The source's end time, Unix seconds. */
  endTs: number;
  image: string | null;
  url: string;
  closed: boolean;
  /** Set once the source has settled it. */
  winner: "yes" | "no" | null;
  /** Polymarket's CLOB token id for YES, for its price history (`/api/history`); null for Panta. */
  historyToken: string | null;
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
  /** JSON array string: [YES token id, NO token id]. */
  clobTokenIds?: string;
}

function firstToken(ids: string | undefined): string | null {
  try {
    const first = (JSON.parse(ids ?? "[]") as string[])[0];
    return first && /^\d+$/.test(first) ? first : null;
  } catch {
    return null;
  }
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
  const rawSlug = eventSlug ?? m.events?.[0]?.slug ?? m.slug;
  const safeSlug = typeof rawSlug === "string" && /^[\w-]+$/.test(rawSlug) ? rawSlug : "";
  const safeImage = typeof m.image === "string" && m.image.startsWith("https://") ? m.image : null;
  return {
    source: "polymarket",
    id: m.id,
    question: m.question,
    category,
    yes,
    endTs,
    image: safeImage,
    url: safeSlug ? `https://polymarket.com/event/${safeSlug}` : "https://polymarket.com",
    closed,
    winner: closed && (yes === 1 || yes === 0) ? (yes === 1 ? "yes" : "no") : null,
    historyToken: firstToken(m.clobTokenIds),
  };
}

/** Polymarket candidates: per category, the busiest open events' most contested market. */
async function polymarketCandidates(nowSecs: number): Promise<ExternalMarket[]> {
  const out: ExternalMarket[] = [];
  await Promise.all(
    MIRROR_CATEGORIES.map(async ({ tag, label }) => {
      try {
        const res = await fetch(
          `${GAMMA}/events?active=true&closed=false&limit=15&order=volume24hr&ascending=false&tag_slug=${tag}`,
          { next: { revalidate: 600 } }
        );
        if (!res.ok) return;
        const events = (await res.json()) as { slug: string; markets?: GammaMarket[] }[];
        for (const e of events) {
          // Events split into many buckets ("360-379 tweets", "exact margin 1-6") make poor cards:
          // each bucket is a long shot without its siblings. Keep yes/no-style events only.
          if ((e.markets?.length ?? 0) > MAX_EVENT_MARKETS) continue;
          const best = (e.markets ?? [])
            .filter((m) => m.question.trim().endsWith("?"))
            .map((m) => parse(m, label, e.slug))
            .filter((m): m is ExternalMarket => m !== null && !m.closed && inWindow(m, nowSecs))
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

/** Events with more markets than this are bucketed ranges, not yes/no questions. */
const MAX_EVENT_MARKETS = 3;

/** Ends 2 h–10 d from now and is still contested (5–95%). */
function inWindow(m: ExternalMarket, nowSecs: number): boolean {
  return m.endTs - nowSecs >= 2 * 3600 && m.endTs - nowSecs <= 10 * 86_400 && m.yes > 0.05 && m.yes < 0.95;
}

// ---------------------------------------------------------------- Panta

/** A Panta catalog row or market detail (docs.panta.market, "Get market"). */
interface PantaMarket {
  marketId: string;
  category: string;
  title: string;
  images?: string[];
  phase?: "primary" | "secondary" | "resolved" | "cancelled";
  endTime: number;
  resolved?: boolean;
  /** Null on catalog rows; filled from chain on the detail endpoint. */
  yesPrice?: string | null;
  primaryYesPrice?: string | null;
  secondaryYesPrice?: string | null;
}

const PANTA_CANDIDATES_PER_CATEGORY = 2;
const PANTA_PAGES = 3;

/** FNV-1a, 32-bit: stable across runs, so a Panta market always maps to the same pm-AMM id. */
function fnv1a(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

async function panta<T>(path: string, revalidate: number): Promise<T | null> {
  const key = process.env.PANTA_API_KEY;
  if (!key) return null;
  try {
    const res = await fetch(`${PANTA}${path}`, { headers: { "X-Api-Key": key }, next: { revalidate } });
    // Visible in the deployment's runtime logs: status and path only, never the key.
    if (!res.ok) console.warn(`panta ${res.status} ${path.split("?")[0]}`);
    return res.ok ? ((await res.json()) as T) : null;
  } catch (err) {
    console.warn(`panta request failed ${path.split("?")[0]}: ${err instanceof Error ? err.message : "error"}`);
    return null;
  }
}

/** Category slugs from `GET /categories/` (shape not documented: strings or objects). */
async function pantaCategories(): Promise<string[]> {
  // Live API (2026-12-07) answers `{ categories: [...] }`; older docs suggest a bare list or
  // `{ items }`. Each entry may be a string or an object naming the category.
  const body = await panta<unknown>("/categories/", 3600);
  const wrapped = body as { categories?: unknown[]; items?: unknown[] } | null;
  const list: unknown[] = Array.isArray(body) ? body : (wrapped?.categories ?? wrapped?.items ?? []);
  const names = list
    .map((c) => {
      if (typeof c === "string") return c;
      const o = (c ?? {}) as Record<string, unknown>;
      return [o.slug, o.key, o.id, o.value, o.category, o.name].find((v): v is string => typeof v === "string" && v.length > 0);
    })
    .filter((c): c is string => typeof c === "string");
  if (body !== null && names.length === 0) {
    const sample = list[0];
    console.warn(`panta categories: none parsed; body keys ${Object.keys(body as object).join(",")}; first entry ${sample && typeof sample === "object" ? Object.keys(sample).join(",") : typeof sample}`);
  }
  return names;
}

/** Every catalog row in one phase, up to three pages of 50. */
async function pantaList(query: string): Promise<PantaMarket[]> {
  const out: PantaMarket[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < PANTA_PAGES; page++) {
    const body: { items?: PantaMarket[]; nextCursor?: string | null } | null = await panta(
      `/markets/?${query}&limit=50${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
      300
    );
    out.push(...(body?.items ?? []));
    cursor = body?.nextCursor ?? null;
    if (!cursor) break;
  }
  return out;
}

function pantaYes(m: PantaMarket): number {
  return Number(m.yesPrice ?? m.secondaryYesPrice ?? m.primaryYesPrice);
}

function fromPanta(m: PantaMarket, winner: "yes" | "no" | null): ExternalMarket {
  const closed = Boolean(m.resolved) || m.phase === "resolved" || m.phase === "cancelled";
  return {
    source: "panta",
    id: m.marketId,
    question: m.title,
    category: m.category.toLowerCase(),
    yes: pantaYes(m),
    endTs: m.endTime,
    image: m.images?.[0] ?? null,
    url: "https://panta.market",
    closed,
    winner,
    historyToken: null,
  };
}

/** Panta candidates: per category, the open markets in the window, priced from their detail. */
async function pantaCandidates(nowSecs: number): Promise<ExternalMarket[]> {
  const categories = await pantaCategories();
  const out: ExternalMarket[] = [];
  await Promise.all(
    categories.map(async (category) => {
      const rows = (await pantaList(`category=${encodeURIComponent(category)}&status=primary`))
        .filter((m) => !m.resolved && m.endTime - nowSecs >= 2 * 3600 && m.endTime - nowSecs <= 10 * 86_400)
        .slice(0, PANTA_CANDIDATES_PER_CATEGORY);
      for (const row of rows) {
        const d = await panta<PantaMarket>(`/markets/${row.marketId}/`, 120);
        if (!d) continue;
        const m = fromPanta(d, null);
        if (Number.isFinite(m.yes) && inWindow(m, nowSecs)) out.push(m);
      }
    })
  );
  return out;
}

/** Panta's open markets (every category, primary and secondary phases), for matching questions. */
export async function pantaCatalog(): Promise<{ marketId: string; title: string }[]> {
  const categories = await pantaCategories();
  const lists = await Promise.all(
    categories.flatMap((c) => ["primary", "secondary"].map((phase) => pantaList(`category=${encodeURIComponent(c)}&status=${phase}`)))
  );
  return lists.flat().filter((m) => !m.resolved);
}

/** One Panta market's live YES price (detail endpoint; catalog rows carry none), or null. */
export async function pantaPrice(marketId: string): Promise<number | null> {
  const d = await panta<PantaMarket>(`/markets/${marketId}/`, 60);
  const yes = d ? pantaYes(d) : NaN;
  return Number.isFinite(yes) && yes > 0 && yes < 1 ? yes : null;
}

/** A Panta market's current state and, once settled, its winner (resolution summary `outcome`). */
async function lookupPanta(hashKey: string): Promise<ExternalMarket | null> {
  const want = Number(hashKey);
  let row: PantaMarket | undefined;
  for (const phase of ["primary", "secondary", "resolved"]) {
    row = (await pantaList(`status=${phase}`)).find((m) => fnv1a(m.marketId) % 1_000_000_000 === want);
    if (row) break;
  }
  if (!row) return null;
  const d = (await panta<PantaMarket>(`/markets/${row.marketId}/`, 60)) ?? row;
  let winner: "yes" | "no" | null = null;
  if (d.resolved || d.phase === "resolved") {
    const summary = await panta<{ phase?: string; outcome?: "yes" | "no" | null }>(`/markets/${row.marketId}/resolution-summary/`, 300);
    winner = summary?.phase === "post_resolution" && (summary.outcome === "yes" || summary.outcome === "no") ? summary.outcome : null;
  }
  return fromPanta(d, winner);
}

// ---------------------------------------------------------------- Both sources

/**
 * Markets worth mirroring now, from Polymarket (no key) and Panta (with `PANTA_API_KEY`): open,
 * contested (5–95%), ending between 2 hours and 10 days from now.
 */
export async function mirrorCandidates(nowSecs: number): Promise<ExternalMarket[]> {
  const [poly, pnt] = await Promise.all([polymarketCandidates(nowSecs), pantaCandidates(nowSecs)]);
  return [...poly, ...pnt];
}

/** The pm-AMM market id for a mirrored market. */
export function mirrorMarketId(m: Pick<ExternalMarket, "source" | "id">): bigint {
  return m.source === "polymarket"
    ? BigInt(MIRROR_MARKET_ID_BASE) + BigInt(m.id)
    : BigInt(PANTA_MARKET_ID_BASE) + BigInt(fnv1a(m.id) % 1_000_000_000);
}

/**
 * Which source a pm-AMM market id mirrors, with the key to look it up (Polymarket's id, or the
 * hash of Panta's), or null when it is not a mirrored market.
 */
export function mirrorSource(marketId: bigint): { source: ExternalSource; key: string } | null {
  const poly = BigInt(MIRROR_MARKET_ID_BASE);
  const pnt = BigInt(PANTA_MARKET_ID_BASE);
  if (marketId > poly && marketId < poly + MIRROR_SPAN) return { source: "polymarket", key: (marketId - poly).toString() };
  if (marketId >= pnt && marketId < pnt + MIRROR_SPAN) return { source: "panta", key: (marketId - pnt).toString() };
  return null;
}

/** One mirrored market's current state (price, closed, result) at its source. */
export async function lookupExternal(source: ExternalSource, key: string, category: string): Promise<ExternalMarket | null> {
  if (source === "panta") return lookupPanta(key);
  try {
    const res = await fetch(`${GAMMA}/markets/${key}`, { next: { revalidate: 60 } });
    if (!res.ok) return null;
    return parse((await res.json()) as GammaMarket, category);
  } catch {
    return null;
  }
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
