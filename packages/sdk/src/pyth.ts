import {
  BPS_DENOMINATOR,
  MAX_ORACLE_AGE_SECS,
  MAX_ORACLE_CONF_BPS,
  PYTH_HERMES_URL,
} from "./constants.js";

/** Live Pyth oracle price snapshot with staleness and confidence gate status. */
export interface PythPriceSnapshot {
  /** Pyth feed ID (64-char hex string, no 0x prefix). */
  feedId: string;
  /** Spot price in USD (float for display only; never used in on-chain math). */
  priceUsd: number;
  /** Price scaled to 1e6 fixed-point integer matching on-chain representation. */
  price1e6: bigint;
  /** Confidence interval in USD. */
  confUsd: number;
  /** Unix timestamp (seconds) when Pyth published this price. */
  publishTime: number;
  /** True when age > 30s or conf/price > 1%; UI must show "price paused" and block swipes. */
  isPaused: boolean;
  /** Human-readable reason when paused, or null when healthy. */
  pauseReason: "stale" | "confidence" | "invalid" | null;
}

interface HermesPriceParsed {
  id: string;
  price: {
    price: string;
    conf: string;
    expo: number;
    publish_time: number;
  };
}

/**
 * Evaluates raw Pyth price fields against the protocol's 30s staleness and 1% confidence gates.
 *
 * @param feedId - 64-char hex Pyth feed ID.
 * @param rawPrice - Raw integer price string from Hermes.
 * @param rawConf - Raw integer confidence string from Hermes.
 * @param expo - Decimal exponent (e.g. -8).
 * @param publishTime - Unix timestamp (seconds) of the update.
 * @param nowSecs - Current Unix timestamp (seconds), defaults to `Math.floor(Date.now() / 1000)`.
 * @returns Normalized `PythPriceSnapshot` with `isPaused` gate computed.
 */
export function evaluatePythPrice(
  feedId: string,
  rawPrice: string,
  rawConf: string,
  expo: number,
  publishTime: number,
  nowSecs: number = Math.floor(Date.now() / 1000)
): PythPriceSnapshot {
  const p = BigInt(rawPrice);
  const c = BigInt(rawConf);
  const scale = 10 ** expo;
  const priceUsd = Number(rawPrice) * scale;
  const confUsd = Number(rawConf) * scale;

  // Normalize to 1e6 fixed-point integer (target exponent = -6)
  const expDiff = expo - -6;
  const price1e6 =
    p <= 0n
      ? 0n
      : expDiff >= 0
        ? p * 10n ** BigInt(expDiff)
        : p / 10n ** BigInt(-expDiff);

  if (p <= 0n || price1e6 <= 0n) {
    return {
      feedId,
      priceUsd: 0,
      price1e6: 0n,
      confUsd: 0,
      publishTime,
      isPaused: true,
      pauseReason: "invalid",
    };
  }

  const age = nowSecs - publishTime;
  if (age > MAX_ORACLE_AGE_SECS) {
    return {
      feedId,
      priceUsd,
      price1e6,
      confUsd,
      publishTime,
      isPaused: true,
      pauseReason: "stale",
    };
  }

  if (c * BigInt(BPS_DENOMINATOR) > p * BigInt(MAX_ORACLE_CONF_BPS)) {
    return {
      feedId,
      priceUsd,
      price1e6,
      confUsd,
      publishTime,
      isPaused: true,
      pauseReason: "confidence",
    };
  }

  return {
    feedId,
    priceUsd,
    price1e6,
    confUsd,
    publishTime,
    isPaused: false,
    pauseReason: null,
  };
}

/** Raw Pyth price fields as Hermes returns them, before gating. Safe to send as JSON. */
export interface PythRawPrice {
  /** Pyth feed ID (64-char hex string, no 0x prefix). */
  feedId: string;
  /** Raw integer price string. */
  price: string;
  /** Raw integer confidence string. */
  conf: string;
  /** Decimal exponent (e.g. -8). */
  expo: number;
  /** Unix timestamp (seconds) of the update. */
  publishTime: number;
}

/** Options for Hermes requests. */
export interface HermesRequestOptions {
  /** Hermes base URL (defaults to `https://hermes.pyth.network`). */
  hermesUrl?: string;
  /**
   * Pyth API key, sent as `Authorization: Bearer`. Required by Hermes since the Aug 26, 2026
   * Pyth Core upgrade. Server-side only: Hermes does not accept browser access tokens.
   */
  apiKey?: string;
  /** Unix seconds. When set, fetches the price published at that time instead of the latest. */
  publishTime?: number;
  /** Extra fetch options, e.g. framework cache hints. */
  init?: RequestInit;
}

/**
 * Fetches raw, ungated Pyth prices from Hermes. Use this where the gate must run later on a
 * different clock (e.g. a server relaying prices to a browser that re-evaluates every second).
 *
 * @param feedIds - List of 64-char hex Pyth feed IDs.
 * @param options - Hermes URL, API key, optional historical `publishTime`.
 * @returns Map of feedId -> `PythRawPrice`.
 */
export async function fetchPythRawPrices(
  feedIds: readonly string[],
  options: HermesRequestOptions = {}
): Promise<Record<string, PythRawPrice>> {
  const params = new URLSearchParams();
  for (const id of feedIds) {
    params.append("ids[]", id);
  }
  params.set("parsed", "true");
  params.set("encoding", "hex");
  const base = options.hermesUrl ?? PYTH_HERMES_URL;
  const path = options.publishTime === undefined ? "latest" : String(options.publishTime);
  const headers = new Headers(options.init?.headers);
  if (options.apiKey) {
    headers.set("Authorization", `Bearer ${options.apiKey}`);
  }
  const res = await fetch(`${base}/v2/updates/price/${path}?${params.toString()}`, {
    ...options.init,
    headers,
  });
  if (!res.ok) {
    throw new Error(`Pyth Hermes request failed: HTTP ${res.status}`);
  }
  const json = (await res.json()) as { parsed?: HermesPriceParsed[] };
  const out: Record<string, PythRawPrice> = {};
  for (const item of json.parsed ?? []) {
    out[item.id] = {
      feedId: item.id,
      price: item.price.price,
      conf: item.price.conf,
      expo: item.price.expo,
      publishTime: item.price.publish_time,
    };
  }
  return out;
}

/**
 * Runs the 30s / 1% gate on a raw price.
 *
 * @param raw - Raw Hermes fields.
 * @param nowSecs - Current Unix timestamp (seconds), defaults to now.
 */
export function evaluatePythRawPrice(
  raw: PythRawPrice,
  nowSecs: number = Math.floor(Date.now() / 1000)
): PythPriceSnapshot {
  return evaluatePythPrice(raw.feedId, raw.price, raw.conf, raw.expo, raw.publishTime, nowSecs);
}

/**
 * Fetches Pyth prices from Hermes and runs the 30s / 1% gate on each.
 *
 * @param feedIds - List of 64-char hex Pyth feed IDs.
 * @param options - Hermes URL, API key, optional historical `publishTime`.
 * @returns Map of feedId -> `PythPriceSnapshot`.
 */
export async function fetchPythPrices(
  feedIds: readonly string[],
  options: HermesRequestOptions = {}
): Promise<Record<string, PythPriceSnapshot>> {
  const raw = await fetchPythRawPrices(feedIds, options);
  const nowSecs = Math.floor(Date.now() / 1000);
  const out: Record<string, PythPriceSnapshot> = {};
  for (const [id, r] of Object.entries(raw)) {
    out[id] = evaluatePythRawPrice(r, nowSecs);
  }
  return out;
}
