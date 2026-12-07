import type { AssetSymbol } from "./assets";
import type { FeedCard } from "./feed-types";

/** What the user last saw on a card: when, and its headline number then (price or yes odds). */
export interface SeenRecord {
  at: number;
  value: number;
}

/** How a card changed since the user last saw it; shown on the card as "since you looked". */
export interface SinceSeen {
  /** Seconds since it was last on screen. */
  agoSecs: number;
  /** Relative change for perps (0.012 = +1.2%), percentage points of yes for predictions. */
  delta: number;
}

/** Weight on relevance vs. variety in MMR; Carbonell & Goldstein found 0.5–0.8 works for lists. */
const LAMBDA = 0.7;
/** A seen card's penalty halves roughly every 7 minutes (e-folding 10 min). */
const SEEN_DECAY_SECS = 600;
/**
 * Exploration: uniform noise added per card per round. Deterministic scores give every repeat
 * round the same order; a little noise (epsilon-greedy style, as in bandit news recommenders,
 * Li et al., WWW 2010) varies it while strong cards still tend to lead.
 */
const EXPLORE = 0.5;

/** Headline number a card shows: price for perps, yes odds for predictions. */
export function headline(card: FeedCard, perpPrice: number | undefined): number | null {
  if (card.kind === "prediction") return card.probYes;
  return perpPrice && perpPrice > 0 ? perpPrice : null;
}

/** Change since last seen, in the card's own units, or null if never seen or unknown. */
export function sinceSeen(card: FeedCard, seen: SeenRecord | undefined, now: number, value: number | null): SinceSeen | null {
  if (!seen || value === null) return null;
  const delta = card.kind === "perp" ? (value - seen.value) / seen.value : (value - seen.value) * 100;
  return { agoSecs: now - seen.at, delta };
}

/** A change big enough to be news: 1% on a perp, 3 points of odds on a prediction. */
function isNews(card: FeedCard, s: SinceSeen | null): boolean {
  if (!s) return false;
  return card.kind === "perp" ? Math.abs(s.delta) >= 0.01 : Math.abs(s.delta) >= 3;
}

/**
 * How much this card deserves the next slot. Signals, each in [0, 1]-ish:
 * - novelty: never seen +1; seen recently is penalized, decaying over ~10 minutes, unless it moved;
 * - urgency: predictions closing within 6 hours;
 * - contested: odds near 50% are where a view matters most;
 * - momentum: perps that moved a lot over 24h;
 * - relevance: assets the user already holds.
 */
export function relevance(
  card: FeedCard,
  ctx: { now: number; seen: Map<string, SeenRecord>; held: ReadonlySet<AssetSymbol>; value: number | null }
): number {
  const seen = ctx.seen.get(card.id);
  let score = 0;
  if (!seen) score += 1;
  else {
    const since = sinceSeen(card, seen, ctx.now, ctx.value);
    score -= Math.exp(-(ctx.now - seen.at) / SEEN_DECAY_SECS);
    if (isNews(card, since)) score += 0.8;
  }
  if (card.kind === "prediction") {
    const hoursLeft = (card.expiryTs - ctx.now) / 3600;
    if (hoursLeft < 6) score += 0.6 * Math.max(0, 1 - hoursLeft / 6);
    if (card.probYes > 0.35 && card.probYes < 0.65) score += 0.2;
  } else if (card.open24hUsd && ctx.value) {
    score += 0.5 * Math.min(1, Math.abs(ctx.value / card.open24hUsd - 1) / 0.05);
  }
  if (card.symbol && ctx.held.has(card.symbol)) score += 0.5;
  // Real-world events are a different kind of content: a small boost keeps them in the mix.
  if (card.kind === "prediction" && (card.event || card.external)) score += 0.3;
  return score;
}

/** Same asset is near-duplicate content; same kind is a little similar. */
function similarity(a: FeedCard, b: FeedCard | undefined): number {
  if (!b) return 0;
  if (a.symbol !== null && a.symbol === b.symbol) return 1;
  const sportA = a.kind === "prediction" ? a.event?.sport : undefined;
  const sportB = b.kind === "prediction" ? b.event?.sport : undefined;
  if (sportA && sportA === sportB) return 0.6;
  const catA = a.kind === "prediction" ? a.external?.category : undefined;
  const catB = b.kind === "prediction" ? b.external?.category : undefined;
  if (catA && catA === catB) return 0.6;
  return a.kind === b.kind ? 0.3 : 0;
}

/**
 * Orders one round of the feed by Maximal Marginal Relevance (Carbonell & Goldstein, SIGIR 1998):
 * each pick maximizes `λ·relevance − (1−λ)·similarity to the previous card`, so strong cards come
 * first without the same asset twice in a row (topic diversification, Ziegler et al., WWW 2005).
 * Every card appears once per round; rounds are rebuilt with fresh "seen" state plus a little
 * exploration noise, so repeats come back in a different order and lead only when something
 * changed or chance favours them.
 */
export function rankRound(
  cards: readonly FeedCard[],
  ctx: {
    now: number;
    seen: Map<string, SeenRecord>;
    held: ReadonlySet<AssetSymbol>;
    valueOf: (card: FeedCard) => number | null;
    previous?: FeedCard;
    /** Uniform [0, 1); injectable for tests. */
    random?: () => number;
  }
): FeedCard[] {
  const random = ctx.random ?? Math.random;
  const pool = cards.map((card) => ({
    card,
    rel: relevance(card, { ...ctx, value: ctx.valueOf(card) }) + EXPLORE * random(),
  }));
  const out: FeedCard[] = [];
  let prev = ctx.previous;
  while (pool.length > 0) {
    let best = 0;
    let bestScore = -Infinity;
    pool.forEach(({ card, rel }, i) => {
      const s = LAMBDA * rel - (1 - LAMBDA) * similarity(card, prev);
      if (s > bestScore) {
        bestScore = s;
        best = i;
      }
    });
    const [pick] = pool.splice(best, 1);
    if (!pick) break;
    out.push(pick.card);
    prev = pick.card;
  }
  return out;
}
