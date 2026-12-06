import { Connection, PublicKey } from "@solana/web3.js";
import {
  BPS_DENOMINATOR,
  MAX_ORACLE_AGE_SECS,
  MAX_ORACLE_CONF_BPS,
  PYTH_HERMES_URL,
  PYTH_PRICE_ACCOUNTS,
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

/**
 * Fetches latest validated Pyth price snapshots for one or more feed IDs via Hermes REST API.
 *
 * @param feedIds - List of 64-char hex Pyth feed IDs.
 * @param hermesUrl - Optional Hermes base URL (defaults to `https://hermes.pyth.network`).
 * @returns Map of feedId -> `PythPriceSnapshot`.
 */
export async function fetchPythPrices(
  feedIds: readonly string[],
  hermesUrl: string = PYTH_HERMES_URL
): Promise<Record<string, PythPriceSnapshot>> {
  const params = new URLSearchParams();
  for (const id of feedIds) {
    params.append("ids[]", id);
  }
  const res = await fetch(`${hermesUrl}/v2/updates/price/latest?${params.toString()}`);
  if (!res.ok) {
    throw new Error(`Pyth Hermes request failed: HTTP ${res.status}`);
  }
  const json = (await res.json()) as { parsed?: HermesPriceParsed[] };
  const nowSecs = Math.floor(Date.now() / 1000);
  const out: Record<string, PythPriceSnapshot> = {};

  for (const item of json.parsed ?? []) {
    out[item.id] = evaluatePythPrice(
      item.id,
      item.price.price,
      item.price.conf,
      item.price.expo,
      item.price.publish_time,
      nowSecs
    );
  }
  return out;
}

/**
 * Reads live Pyth `PriceUpdateV2` accounts directly from Solana RPC (zero external HTTP deps)
 * and evaluates each against the protocol's 30s staleness and 1% confidence gates.
 *
 * @param connection - Solana RPC connection (devnet or mainnet).
 * @param accounts - Map of symbol -> Pyth `PriceUpdateV2` account public key.
 * @returns Map of symbol -> `PythPriceSnapshot`.
 */
export async function fetchPythPricesOnChain<K extends string = keyof typeof PYTH_PRICE_ACCOUNTS>(
  connection: Connection,
  accounts: Record<K, PublicKey> = PYTH_PRICE_ACCOUNTS as unknown as Record<K, PublicKey>
): Promise<Record<K, PythPriceSnapshot>> {
  const keys = Object.keys(accounts) as K[];
  const pubkeys = keys.map((k) => accounts[k]);
  const infos = await connection.getMultipleAccountsInfo(pubkeys);
  const nowSecs = Math.floor(Date.now() / 1000);
  const out = {} as Record<K, PythPriceSnapshot>;

  keys.forEach((sym, i) => {
    const info = infos[i];
    if (!info || info.data.length < 133 || info.data[40] !== 1) {
      out[sym] = {
        feedId: "",
        priceUsd: 0,
        price1e6: 0n,
        confUsd: 0,
        publishTime: 0,
        isPaused: true,
        pauseReason: "invalid",
      };
      return;
    }
    const d = info.data;
    const m = 41;
    const feedId = Buffer.from(d.subarray(m, m + 32)).toString("hex");
    const rawPrice = d.readBigInt64LE(m + 32).toString();
    const rawConf = d.readBigUInt64LE(m + 40).toString();
    const expo = d.readInt32LE(m + 48);
    const publishTime = Number(d.readBigInt64LE(m + 52));
    out[sym] = evaluatePythPrice(feedId, rawPrice, rawConf, expo, publishTime, nowSecs);
  });

  return out;
}

