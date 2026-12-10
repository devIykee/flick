import "server-only";

/**
 * Real fixtures, team media and TV listings from TheSportsDB (https://www.thesportsdb.com), used
 * for football and basketball prediction markets. No hackathon partner provides sports data, and
 * pm-AMM has no oracle, so these markets are created and settled by Flick's keeper from this
 * source (see `lib/keeper-jobs.ts`); the card says so.
 *
 * Free tier: `SPORTSDB_API_KEY` defaults to TheSportsDB's public test key "123" (the old "3" key
 * was retired). It returns about one fixture per league / team request and allows ~30 requests a
 * minute, so responses are cached through Next's data cache.
 */

const KEY = process.env.SPORTSDB_API_KEY ?? "123";
const BASE = `https://www.thesportsdb.com/api/v1/json/${KEY}`;

/** Market ids for sports markets: `SPORTS_MARKET_ID_BASE + idEvent`, so creation is idempotent. */
export const SPORTS_MARKET_ID_BASE = 7_000_000_000;
/**
 * Width of the sports id range. TheSportsDB event ids are far below 1e9; price markets use
 * millisecond timestamps (~1.8e12) as ids, which this keeps out of the range.
 */
const SPORTS_MARKET_ID_SPAN = 1_000_000_000n;

/** The TheSportsDB event id behind a pm-AMM market id, or null when the id is not a sports market. */
export function sportsEventId(marketId: bigint): string | null {
  const base = BigInt(SPORTS_MARKET_ID_BASE);
  return marketId > base && marketId < base + SPORTS_MARKET_ID_SPAN ? (marketId - base).toString() : null;
}

/** Leagues whose next fixture we list: Premier League, LaLiga, Serie A, Bundesliga, Ligue 1, Champions League, Europa League, MLS, NBA, NFL, NHL. */
const LEAGUES = [4328, 4335, 4332, 4331, 4334, 4480, 4481, 4346, 4387, 4391, 4380];
/** Clubs whose next fixture we also list (ids verified with `searchteams.php` on 2026-12-07). */
const TEAMS = [133604, 133613, 133602, 133610, 133612, 133738, 133739, 133664, 133676, 133681, 134867, 134865];

/** Sports Flick lists. */
export type Sport = "football" | "basketball" | "american football" | "hockey";
const SPORT_BY_NAME: Record<string, Sport> = {
  Soccer: "football",
  Basketball: "basketball",
  "American Football": "american football",
  "Ice Hockey": "hockey",
};

/** One upcoming fixture. */
export interface Fixture {
  idEvent: string;
  sport: Sport;
  league: string;
  home: string;
  away: string;
  idHome: string;
  idAway: string;
  /** Kickoff, Unix seconds (UTC). */
  kickoffTs: number;
  venue: string | null;
}

/** Media and listings that make an event card worth a look. */
export interface EventMedia {
  homeBadge: string | null;
  awayBadge: string | null;
  /** True 16:9 stadium / team action photo (`strFanart1/medium`), when available. */
  homeBanner: string | null;
  /** Official 6-digit hex team colors for broadcast matchday wash. */
  homeColor: string | null;
  awayColor: string | null;
  /** YouTube id of the most recent official highlights involving the home (else away) team. */
  highlightsVideoId: string | null;
  /** What those highlights show, e.g. "Arsenal vs Manchester City". */
  highlightsTitle: string | null;
  /** Broadcasters by country, e.g. Paramount+ US (United States). */
  tv: { channel: string; country: string }[];
}

interface RawEvent {
  idEvent: string;
  strSport: string;
  strLeague: string;
  strHomeTeam: string;
  strAwayTeam: string;
  idHomeTeam: string;
  idAwayTeam: string;
  strTimestamp: string | null;
  strVenue: string | null;
  strStatus: string | null;
  strVideo: string | null;
  strEvent: string;
  intHomeScore: string | null;
  intAwayScore: string | null;
}

async function get<T>(path: string, revalidateSecs: number): Promise<T | null> {
  try {
    const res = await fetch(`${BASE}/${path}`, { next: { revalidate: revalidateSecs } });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

function toFixture(e: RawEvent): Fixture | null {
  const sport = SPORT_BY_NAME[e.strSport] ?? null;
  if (!sport || !e.strTimestamp) return null;
  const kickoffTs = Math.floor(Date.parse(`${e.strTimestamp.replace(/Z?$/, "")}Z`) / 1000);
  if (!Number.isFinite(kickoffTs)) return null;
  return {
    idEvent: e.idEvent,
    sport,
    league: e.strLeague,
    home: e.strHomeTeam,
    away: e.strAwayTeam,
    idHome: e.idHomeTeam,
    idAway: e.idAwayTeam,
    kickoffTs,
    venue: e.strVenue,
  };
}

/** Upcoming fixtures across the listed leagues and clubs, marquee ones first, then soonest. */
export async function upcomingFixtures(nowSecs: number): Promise<Fixture[]> {
  const responses = await Promise.all([
    ...LEAGUES.map((id) => get<{ events: RawEvent[] | null }>(`eventsnextleague.php?id=${id}`, 3600)),
    ...TEAMS.map((id) => get<{ events: RawEvent[] | null }>(`eventsnext.php?id=${id}`, 3600)),
  ]);
  const byId = new Map<string, Fixture>();
  for (const r of responses) {
    for (const e of r?.events ?? []) {
      const f = toFixture(e);
      if (f && f.kickoffTs > nowSecs && e.strStatus !== "FT") byId.set(f.idEvent, f);
    }
  }
  // Marquee first: matches with a listed club or in the Champions League draw people in.
  const star = (f: Fixture) => (TEAMS.includes(Number(f.idHome)) || TEAMS.includes(Number(f.idAway)) || f.league === "UEFA Champions League" ? 0 : 1);
  return [...byId.values()].sort((a, b) => star(a) - star(b) || a.kickoffTs - b.kickoffTs);
}

/** The fixture for an event id (status and score included when finished). */
export async function lookupEvent(idEvent: string): Promise<(Fixture & { finished: boolean; homeScore: number | null; awayScore: number | null; status: string | null }) | null> {
  const r = await get<{ events: RawEvent[] | null }>(`lookupevent.php?id=${idEvent}`, 300);
  const e = r?.events?.[0];
  if (!e) return null;
  const f = toFixture(e);
  if (!f) return null;
  const homeRaw = e.intHomeScore === null || e.intHomeScore === "" ? null : Number(e.intHomeScore);
  const awayRaw = e.intAwayScore === null || e.intAwayScore === "" ? null : Number(e.intAwayScore);
  const homeScore = homeRaw !== null && Number.isInteger(homeRaw) && homeRaw >= 0 ? homeRaw : null;
  const awayScore = awayRaw !== null && Number.isInteger(awayRaw) && awayRaw >= 0 ? awayRaw : null;
  const finished = ["FT", "AET", "PEN", "Match Finished"].includes(e.strStatus ?? "") && homeScore !== null && awayScore !== null;
  return { ...f, finished, homeScore, awayScore, status: e.strStatus };
}

/** `https://www.youtube.com/watch?v=XDmHFmGl5zI` → `XDmHFmGl5zI`. */
function youtubeId(url: string | null): string | null {
  if (!url) return null;
  const m = /(?:v=|youtu\.be\/|embed\/)([\w-]{11})/.exec(url);
  return m?.[1] ?? null;
}

/** The first of these YouTube videos that may be embedded on other sites (oEmbed 200), or null. */
async function firstEmbeddable(ids: readonly string[]): Promise<string | null> {
  for (const id of ids.slice(0, 4)) {
    try {
      const res = await fetch(`https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=${id}&format=json`, {
        next: { revalidate: 86_400 },
      });
      if (res.ok) return id;
    } catch {
      // An unreachable check counts as not embeddable: the card's still is the safe fallback.
    }
  }
  return null;
}

const httpsUrl = (url: string | null | undefined): string | null =>
  typeof url === "string" && url.startsWith("https://") ? url : null;

/** Accepts a valid 6-digit `#rrggbb` hex color, skipping near-white/black when a richer club color exists. */
function pickTeamColor(c1?: string | null, c2?: string | null, c3?: string | null): string | null {
  const valid = [c1, c2, c3]
    .map((c) => (typeof c === "string" ? c.trim() : ""))
    .filter((c) => /^#[0-9a-fA-F]{6}$/.test(c));
  if (valid.length === 0) return null;
  const chromatic = valid.find((hex) => {
    const r = Number.parseInt(hex.slice(1, 3), 16);
    const g = Number.parseInt(hex.slice(3, 5), 16);
    const b = Number.parseInt(hex.slice(5, 7), 16);
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const lum = (r + g + b) / 3;
    return max - min >= 28 && lum >= 35 && lum <= 220;
  });
  return chromatic ?? valid[0] ?? null;
}

interface RawTeamMedia {
  strBadge?: string | null;
  strFanart1?: string | null;
  strFanart2?: string | null;
  strColour1?: string | null;
  strColour2?: string | null;
  strColour3?: string | null;
}

/** Badges, official club colors, 16:9 stadium/team fanart, latest highlights, and TV listings. */
export async function eventMedia(f: Fixture): Promise<EventMedia> {
  const [home, away, homeLast, awayLast, tv] = await Promise.all([
    get<{ teams: RawTeamMedia[] | null }>(`lookupteam.php?id=${f.idHome}`, 86_400),
    get<{ teams: RawTeamMedia[] | null }>(`lookupteam.php?id=${f.idAway}`, 86_400),
    get<{ results: RawEvent[] | null }>(`eventslast.php?id=${f.idHome}`, 21_600),
    get<{ results: RawEvent[] | null }>(`eventslast.php?id=${f.idAway}`, 21_600),
    get<{ tvevent: { strChannel: string; strCountry: string }[] | null }>(`lookuptv.php?id=${f.idEvent}`, 21_600),
  ]);
  const homeTeam = home?.teams?.[0];
  const awayTeam = away?.teams?.[0];
  const rawBanner = httpsUrl(homeTeam?.strFanart1) ?? httpsUrl(homeTeam?.strFanart2) ?? httpsUrl(awayTeam?.strFanart1);
  // TheSportsDB R2 serves a ~63 KB 16:9 `/medium` rendition instead of the ~330 KB full upload.
  const homeBanner = rawBanner && rawBanner.includes("r2.thesportsdb.com") && !rawBanner.endsWith("/medium")
    ? `${rawBanner}/medium`
    : rawBanner;

  // Some clubs block playback on other sites, and YouTube then shows an error inside the embed.
  // oEmbed answers 401 for those videos, so only an embeddable one is ever played.
  const withVideos = [...(homeLast?.results ?? []), ...(awayLast?.results ?? [])].filter((e) => youtubeId(e.strVideo));
  const embeddable = await firstEmbeddable(withVideos.map((e) => youtubeId(e.strVideo)!));
  const withVideo = withVideos.find((e) => youtubeId(e.strVideo) === embeddable);
  return {
    homeBadge: httpsUrl(homeTeam?.strBadge),
    awayBadge: httpsUrl(awayTeam?.strBadge),
    homeBanner,
    homeColor: pickTeamColor(homeTeam?.strColour1, homeTeam?.strColour2, homeTeam?.strColour3),
    awayColor: pickTeamColor(awayTeam?.strColour1, awayTeam?.strColour2, awayTeam?.strColour3),
    highlightsVideoId: youtubeId(withVideo?.strVideo ?? null),
    highlightsTitle: withVideo?.strEvent ?? null,
    tv: (tv?.tvevent ?? []).slice(0, 6).map((t) => ({ channel: t.strChannel, country: t.strCountry })),
  };
}

/** "will Arsenal beat Real Madrid?" — fits pm-AMM's name limit. */
export function sportsQuestion(f: Fixture): string {
  return `will ${f.home} beat ${f.away}?`.slice(0, 64);
}
