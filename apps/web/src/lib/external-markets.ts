import "server-only";

import { optimizeImageUrl } from "./media";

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
export type ExternalSource = "polymarket" | "panta" | "world";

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
  const safeImage = optimizeImageUrl(m.image);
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
    image: optimizeImageUrl(m.images?.[0]),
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


// ---------------------------------------------------------------- World (world.xyz)

const WORLD = "https://api.world.xyz/api/v1";
/** Market ids for World mirrors: `WORLD_MARKET_ID_BASE + fnv1a(World market ticker) % 1e9`. */
export const WORLD_MARKET_ID_BASE = 6_000_000_000;
const WORLD_PAGES = 3;

/** A World market as nested in `GET /events?withNestedMarkets=true` (docs.world.xyz). */
interface WorldMarket {
  ticker: string;
  title?: string;
  yesSubTitle?: string;
  status?: string;
  closeTime?: number;
  yesBid?: string | number | null;
  yesAsk?: string | number | null;
  imageUrl?: string | null;
  /** 10000 = YES won, 0 = NO won (basis points), once determined. */
  yesRedemptionValue?: number | null;
}

export interface WorldEvent {
  ticker: string;
  title: string;
  category?: string | null;
  imageUrl?: string | null;
  markets?: WorldMarket[] | null;
}

/** Only the fields flick reads: World's full payload is ~3 MB per page of 200 events. */
function slimEvent(e: WorldEvent): WorldEvent {
  return {
    ticker: e.ticker,
    title: e.title,
    category: e.category ?? null,
    imageUrl: e.imageUrl ?? null,
    markets: (e.markets ?? []).map((m) => ({
      ticker: m.ticker,
      title: m.title,
      yesSubTitle: m.yesSubTitle,
      status: m.status,
      closeTime: m.closeTime,
      yesBid: m.yesBid,
      yesAsk: m.yesAsk,
      imageUrl: m.imageUrl ?? null,
      yesRedemptionValue: m.yesRedemptionValue ?? null,
    })),
  };
}

async function worldEventsPage(status: string, cursor: number | null): Promise<{ events: WorldEvent[]; cursor: number | null }> {
  const key = process.env.WORLD_API_KEY;
  if (!key) return { events: [], cursor: null };
  const q = new URLSearchParams({ status, withNestedMarkets: "true", limit: "200", sortBy: "volume24h" });
  if (cursor !== null) q.set("cursor", String(cursor));
  try {
    // Too large for Next's 2 MB fetch cache, so it is fetched uncached and kept slimmed in memory.
    const res = await fetch(`${WORLD}/events?${q.toString()}`, { headers: { "x-api-key": key }, cache: "no-store" });
    if (!res.ok) {
      console.warn(`world ${res.status} /events?status=${status}`);
      return { events: [], cursor: null };
    }
    const body = (await res.json()) as { events?: WorldEvent[]; cursor?: number | null };
    return { events: (body.events ?? []).map(slimEvent), cursor: body.cursor ?? null };
  } catch {
    return { events: [], cursor: null };
  }
}

/** World event lists per status, slimmed, for 5 minutes per server instance; one load at a time. */
const WORLD_TTL_MS = 5 * 60_000;
const worldCache = new Map<string, { at: number; events: Promise<WorldEvent[]> }>();

/** Up to three pages of World events in one status, most traded first (cached in memory). */
export function worldEventList(status: string): Promise<WorldEvent[]> {
  const hit = worldCache.get(status);
  if (hit && Date.now() - hit.at < WORLD_TTL_MS) return hit.events;
  const events = (async () => {
    const out: WorldEvent[] = [];
    let cursor: number | null = null;
    for (let page = 0; page < WORLD_PAGES; page++) {
      const r = await worldEventsPage(status, cursor);
      out.push(...r.events);
      if (r.cursor === null || r.events.length === 0) break;
      cursor = r.cursor;
    }
    return out;
  })();
  worldCache.set(status, { at: Date.now(), events });
  return events;
}

/** World prices may be 0..1 or cents, strings or numbers (the docs do not say); mid of bid / ask. */
function worldMid(m: WorldMarket): number {
  const bid = Number(m.yesBid);
  const ask = Number(m.yesAsk);
  if (!Number.isFinite(bid) || !Number.isFinite(ask) || ask <= 0) return NaN;
  const mid = (bid + ask) / 2;
  return mid > 1 ? mid / 100 : mid;
}

/** "Lakers vs Celtics: Lakers" for an outcome inside a multi-outcome event; the market title otherwise. */
/**
 * A card title that stands on its own. World splits some questions into one market per outcome
 * or range ("40-41°F" inside "Highest temperature in NYC on Dec 8"), and the market title alone
 * then loses the city or the teams: it is joined to the event title unless it already carries
 * most of the event's words. A plain "Yes" label is never appended.
 */
function worldQuestion(e: WorldEvent, m: WorldMarket, single: boolean): string {
  const side = (m.yesSubTitle ?? "").trim();
  const generic = side === "" || /^(yes|no)$/i.test(side);
  const own = (m.title ?? "").trim();
  const label = generic ? own : side;
  if (!label || label === e.title) return e.title;
  const eventWords = e.title.toLowerCase().split(/\W+/).filter((w) => w.length > 3);
  const shared = eventWords.filter((w) => label.toLowerCase().includes(w)).length;
  const standsAlone = eventWords.length === 0 || shared / eventWords.length >= 0.5;
  if (standsAlone && (single || generic)) return label;
  // One outcome of several always names its outcome, even when the event title mentions it.
  if (!single && !generic) return `${e.title}: ${label}`;
  return e.title.includes(label) ? e.title : `${e.title}: ${label}`;
}

function fromWorld(e: WorldEvent, m: WorldMarket, single: boolean): ExternalMarket {
  const determined = m.status === "determined" || m.status === "finalized";
  return {
    source: "world",
    id: m.ticker,
    question: worldQuestion(e, m, single),
    category: (e.category ?? "world").toLowerCase(),
    yes: worldMid(m),
    endTs: m.closeTime ?? 0,
    image: optimizeImageUrl(m.imageUrl ?? e.imageUrl),
    url: "https://world.xyz",
    closed: determined,
    winner: determined && m.yesRedemptionValue === 10_000 ? "yes" : determined && m.yesRedemptionValue === 0 ? "no" : null,
    historyToken: null,
  };
}

/**
 * World candidates: the most traded active events, and from each the market closest to 50% that
 * closes 2 h–10 d from now (sports markets carry a conservative closeTime, per World's FAQ).
 */
async function worldCandidates(nowSecs: number): Promise<ExternalMarket[]> {
  const out: ExternalMarket[] = [];
  for (const e of await worldEventList("active")) {
    const markets = (e.markets ?? []).filter((m) => m.status === "active" || m.status === undefined);
    const best = markets
      .map((m) => fromWorld(e, m, markets.length === 1))
      .filter((m) => Number.isFinite(m.yes) && inWindow(m, nowSecs))
      .sort((a, b) => Math.abs(a.yes - 0.5) - Math.abs(b.yes - 0.5))[0];
    if (best) out.push(best);
  }
  return out;
}

/** A World mirror's state at the source, found by the hash of its ticker. */
async function lookupWorld(hashKey: string): Promise<ExternalMarket | null> {
  const want = Number(hashKey);
  for (const status of ["active", "determined", "finalized"]) {
    for (const e of await worldEventList(status)) {
      const markets = e.markets ?? [];
      const m = markets.find((x) => fnv1a(x.ticker) % 1_000_000_000 === want);
      if (m) return fromWorld(e, m, markets.length === 1);
    }
  }
  return null;
}

// ---------------------------------------------------------------- Both sources

/**
 * Markets worth mirroring now, from Polymarket (no key) and Panta (with `PANTA_API_KEY`): open,
 * contested (5–95%), ending between 2 hours and 10 days from now.
 */
export async function mirrorCandidates(nowSecs: number): Promise<ExternalMarket[]> {
  const [wld, poly, pnt] = await Promise.all([worldCandidates(nowSecs), polymarketCandidates(nowSecs), pantaCandidates(nowSecs)]);
  // World first: a hackathon partner and the deepest Solana-native book.
  return [...wld, ...poly, ...pnt];
}

/** The pm-AMM market id for a mirrored market. */
export function mirrorMarketId(m: Pick<ExternalMarket, "source" | "id">): bigint {
  if (m.source === "polymarket") return BigInt(MIRROR_MARKET_ID_BASE) + BigInt(m.id);
  const base = m.source === "panta" ? PANTA_MARKET_ID_BASE : WORLD_MARKET_ID_BASE;
  return BigInt(base) + BigInt(fnv1a(m.id) % 1_000_000_000);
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
  const wld = BigInt(WORLD_MARKET_ID_BASE);
  if (marketId >= wld && marketId < wld + MIRROR_SPAN) return { source: "world", key: (marketId - wld).toString() };
  return null;
}

/** One mirrored market's current state (price, closed, result) at its source. */
export async function lookupExternal(source: ExternalSource, key: string, category: string): Promise<ExternalMarket | null> {
  if (source === "panta") return lookupPanta(key);
  if (source === "world") return lookupWorld(key);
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
