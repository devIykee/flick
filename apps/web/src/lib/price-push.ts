import "server-only";

import { PYTH_FEED_IDS, PYTH_PRICE_ACCOUNTS } from "@flick/sdk";
import { PythSolanaReceiver } from "@pythnetwork/pyth-solana-receiver";

import { keeperKeypair, keypairWallet } from "./keeper";
import { hermesConfig } from "./server-env";
import { getConnection } from "./solana";

/** Skip the push when every feed is at least this fresh on-chain. */
const FRESH_ENOUGH_SECS = 15;
/** At most one push per server instance in this window, whoever asks. */
const MIN_INTERVAL_MS = 10_000;

let lastPushAt = 0;
let inFlight: Promise<PushResult> | null = null;

/** Outcome of a push attempt, with the HTTP status a route should answer with. */
export interface PushResult {
  status: number;
  body: Record<string, unknown>;
}

/**
 * Refreshes the sponsored on-chain Pyth price accounts that `flick_perps` reads (Pyth Push
 * Oracle, shard 0) for SOL, BTC and ETH. Devnet updates them only every 50–300 s, but trades need
 * a price under 30 s old; anyone may push a newer verified update. Paid by the keeper wallet
 * (about 0.00003 SOL per push of all three).
 *
 * Without `force` it does nothing while every feed is under 15 s old, and at most once per 10 s
 * per instance, so the unauthenticated route cannot be used to drain the keeper. Concurrent
 * callers share one push.
 */
export function pushPrices(force = false): Promise<PushResult> {
  if (inFlight) return inFlight;
  inFlight = push(force).finally(() => {
    inFlight = null;
  });
  return inFlight;
}

async function push(force: boolean): Promise<PushResult> {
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
  if (!force && ages.every((age) => age <= FRESH_ENOUGH_SECS)) {
    return { status: 200, body: { pushed: false, reason: "fresh", ages } };
  }
  if (!force && Date.now() - lastPushAt < MIN_INTERVAL_MS) {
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
    return { status: 502, body: { pushed: false, reason: err instanceof Error ? err.message.slice(0, 200) : "send failed" } };
  }
}
