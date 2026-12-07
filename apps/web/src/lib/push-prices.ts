import "server-only";

import { PYTH_FEED_IDS, PYTH_PRICE_ACCOUNTS } from "@flick/sdk";
import { PythSolanaReceiver } from "@pythnetwork/pyth-solana-receiver";

import { keeperKeypair, keypairWallet } from "@/lib/keeper";
import { hermesConfig } from "@/lib/server-env";
import { getConnection } from "@/lib/solana";

/** Skip the push when every feed is at least this fresh on-chain. */
const FRESH_ENOUGH_SECS = 15;
/** At most one push per server instance in this window, whoever asks. */
const MIN_INTERVAL_MS = 10_000;

export interface PushPricesResult {
  status: number;
  body: Record<string, unknown>;
}

let lastPushAt = 0;
let inFlight: Promise<PushPricesResult> | null = null;

/**
 * Refreshes the canonical on-chain Pyth Push Oracle shard-0 accounts (`SOL`, `BTC`, `ETH`)
 * when any feed is older than `FRESH_ENOUGH_SECS`. Deduplicates concurrent callers by sharing
 * a plain JSON result object (never a single-use `Response` stream).
 */
export function pushFreshPythPrices(): Promise<PushPricesResult> {
  if (inFlight) return inFlight;
  inFlight = runPush().finally(() => {
    inFlight = null;
  });
  return inFlight;
}

async function runPush(): Promise<PushPricesResult> {
  const keeper = keeperKeypair();
  const hermes = hermesConfig();
  if (!keeper || !hermes) {
    return { status: 503, body: { pushed: false, reason: "KEEPER_SECRET_KEY or PYTH_API_KEY not set" } };
  }
  const connection = getConnection();
  const now = Math.floor(Date.now() / 1000);
  const infos = await connection.getMultipleAccountsInfo(Object.values(PYTH_PRICE_ACCOUNTS));
  // PriceUpdateV2.publish_time is at byte 93.
  const ages = infos.map((a) => (a && a.data.length >= 101 ? now - Number(a.data.readBigInt64LE(93)) : Infinity));
  if (ages.every((age) => age <= FRESH_ENOUGH_SECS)) {
    return { status: 200, body: { pushed: false, reason: "fresh", ages } };
  }
  if (Date.now() - lastPushAt < MIN_INTERVAL_MS) {
    return { status: 200, body: { pushed: false, reason: "rate-limited", ages } };
  }
  lastPushAt = Date.now();

  const q = new URLSearchParams({ encoding: "base64" });
  for (const id of Object.values(PYTH_FEED_IDS)) q.append("ids[]", id);
  const res = await fetch(`${hermes.url}/v2/updates/price/latest?${q.toString()}`, {
    headers: { Authorization: `Bearer ${hermes.apiKey}` },
    cache: "no-store",
  });
  if (!res.ok) return { status: 502, body: { pushed: false, reason: `hermes ${res.status}` } };
  const body = (await res.json()) as { binary: { data: string[] } };

  try {
    const receiver = new PythSolanaReceiver({ connection, wallet: keypairWallet(keeper) });
    const builder = receiver.newTransactionBuilder({ closeUpdateAccounts: true });
    await builder.addUpdatePriceFeed(body.binary.data, 0);
    const txs = await builder.buildVersionedTransactions({ computeUnitPriceMicroLamports: 50_000, tightComputeBudget: true });
    const signatures = await receiver.provider.sendAll(txs, { skipPreflight: true });
    return { status: 200, body: { pushed: true, signatures, agesBefore: ages } };
  } catch (err) {
    return {
      status: 502,
      body: { pushed: false, reason: err instanceof Error ? err.message.slice(0, 200) : "send failed" },
    };
  }
}
