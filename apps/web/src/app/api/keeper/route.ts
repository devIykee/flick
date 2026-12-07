import { timingSafeEqual } from "node:crypto";
import {
  buildExecuteTriggerIx,
  buildResolveWithPythIx,
  PM_AMM_PROGRAM_ID,
  DEFAULT_FLICK_PERPS_PROGRAM_ID,
  DEVNET_USDC_MINT,
  fetchPythPricesOnChain,
  getMarketPda,
  PYTH_PRICE_ACCOUNTS,
  USDC_PRECISION,
} from "@flick/sdk";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { PythSolanaReceiver } from "@pythnetwork/pyth-solana-receiver";
import { Keypair, PublicKey, Transaction, sendAndConfirmTransaction } from "@solana/web3.js";
import bs58 from "bs58";

import { keeperKeypair, keypairWallet } from "@/lib/keeper";
import { PERP_MARKETS } from "@/lib/markets";
import { pushFreshPythPrices } from "@/lib/push-prices";
import { fetchResolverTerms, RESOLVER_PROGRAM, type ResolverTerms } from "@/lib/resolver";
import { hermesConfig } from "@/lib/server-env";
import { getConnection } from "@/lib/solana";

export const dynamic = "force-dynamic";
/** Posting Pyth updates and confirming several transactions can take tens of seconds. */
export const maxDuration = 60;

/** `sha256("account:TriggerOrder")[0..8]`. */
const TRIGGER_ORDER_DISCRIMINATOR = Buffer.from([236, 61, 42, 190, 152, 12, 106, 116]);
/** 8 disc + owner + position + market + opened_at + tp + sl + bump. */
const TRIGGER_ORDER_SIZE = 8 + 32 * 3 + 8 * 3 + 1;
const PERPS_PROGRAM = new PublicKey(
  process.env.NEXT_PUBLIC_FLICK_PERPS_PROGRAM_ID ?? DEFAULT_FLICK_PERPS_PROGRAM_ID.toBase58()
);

/** Must match `RESOLUTION_WINDOW_SECS` in `programs/flick_resolver`. */
const RESOLUTION_WINDOW_SECS = 2;
/** Cap resolutions per cron tick so spam markets cannot exhaust Vercel maxDuration or keeper SOL. */
const MAX_RESOLUTIONS_PER_RUN = 5;
const PM_AMM_PROGRAM = new PublicKey(process.env.NEXT_PUBLIC_PM_AMM_PROGRAM_ID ?? PM_AMM_PROGRAM_ID.toBase58());

function isAuthorized(header: string | null, secret: string | undefined): boolean {
  if (!secret || !header) return false;
  const expected = Buffer.from(`Bearer ${secret}`);
  const actual = Buffer.from(header);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

/**
 * Settles one expired market: fetches the Pyth update published at its expiry second from Hermes
 * (historical, so this works any time after expiry), posts it through the Pyth receiver
 * (Wormhole-verified) and calls `resolve_with_pyth` against it. Returns signatures or the reason
 * it could not.
 */
async function resolveMarket(keeper: Keypair, terms: ResolverTerms): Promise<string> {
  const hermes = hermesConfig();
  if (!hermes) return "PYTH_API_KEY not set";
  const res = await fetch(
    `${hermes.url}/v2/updates/price/${terms.expiryTs}?ids[]=${terms.feedId}&encoding=base64&parsed=true`,
    { headers: { Authorization: `Bearer ${hermes.apiKey}` }, cache: "no-store" }
  );
  if (!res.ok) return `Hermes ${res.status}`;
  const body = (await res.json()) as { binary: { data: string[] }; parsed: { price: { publish_time: number } }[] };
  const publishTime = body.parsed[0]?.price.publish_time ?? 0;
  if (publishTime < terms.expiryTs || publishTime > terms.expiryTs + RESOLUTION_WINDOW_SECS) {
    return `no Pyth update in [${terms.expiryTs}, ${terms.expiryTs + RESOLUTION_WINDOW_SECS}] (got ${publishTime})`;
  }
  const receiver = new PythSolanaReceiver({ connection: getConnection(), wallet: keypairWallet(keeper) });
  const builder = receiver.newTransactionBuilder({ closeUpdateAccounts: true });
  await builder.addPostPriceUpdates(body.binary.data);
  await builder.addPriceConsumerInstructions(async (getPriceUpdateAccount) => [
    {
      instruction: buildResolveWithPythIx(
        terms.market,
        getPriceUpdateAccount(`0x${terms.feedId}`),
        RESOLVER_PROGRAM,
        PM_AMM_PROGRAM
      ),
      signers: [],
    },
  ]);
  const txs = await builder.buildVersionedTransactions({ computeUnitPriceMicroLamports: 50_000 });
  const sigs = await receiver.provider.sendAll(txs, { skipPreflight: false });
  return sigs.join(",");
}

/**
 * Executes every take-profit / stop-loss order whose price the live on-chain Pyth index has
 * reached. `execute_trigger` is permissionless and pays the caller 0.10 USDC, so this keeps
 * orders working while their owners are offline. Also resolves every expired, unresolved Flick
 * prediction market at its expiry price, so winners can claim without anyone running a script.
 * Call it every few minutes from any scheduler with `Authorization: Bearer $CRON_SECRET`.
 */
export async function GET(req: Request): Promise<Response> {
  if (!isAuthorized(req.headers.get("authorization"), process.env.CRON_SECRET)) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }
  const keeper = keeperKeypair();
  if (!keeper) return Response.json({ error: "KEEPER_SECRET_KEY not set" }, { status: 500 });

  const connection = getConnection();
  const now = Math.floor(Date.now() / 1000);
  const [orders, initialPrices, terms] = await Promise.all([
    connection.getProgramAccounts(PERPS_PROGRAM, {
      filters: [
        { dataSize: TRIGGER_ORDER_SIZE },
        { memcmp: { offset: 0, bytes: bs58.encode(TRIGGER_ORDER_DISCRIMINATOR) } },
      ],
    }),
    fetchPythPricesOnChain(connection),
    fetchResolverTerms().catch(() => new Map<string, ResolverTerms>()),
  ]);

  // If offline trigger orders exist and any Pyth devnet feed is stale (>30s), push fresh
  // verified updates first so offline TP/SL execution is never starved by devnet feed cadence.
  let prices = initialPrices;
  if (orders.length > 0 && Object.values(prices).some((snap) => snap.isPaused)) {
    const pushRes = await pushFreshPythPrices().catch(() => null);
    if (pushRes?.body.pushed === true) {
      prices = await fetchPythPricesOnChain(connection);
    }
  }

  const markets = new Map(PERP_MARKETS.map((m) => [getMarketPda(m.marketId, PERPS_PROGRAM)[0].toBase58(), m]));
  const positionInfos = await connection.getMultipleAccountsInfo(
    orders.map((o) => new PublicKey(o.account.data.subarray(40, 72)))
  );

  const results: { position: string; outcome: string }[] = [];
  for (const [i, { account }] of orders.entries()) {
    const d = account.data;
    const owner = new PublicKey(d.subarray(8, 40));
    const position = new PublicKey(d.subarray(40, 72));
    const market = markets.get(new PublicKey(d.subarray(72, 104)).toBase58());
    const pos = positionInfos[i];
    const snap = market ? prices[market.symbol] : undefined;
    // Skip orders the program would reject: unknown market, no position, stale order, paused price.
    if (!market || !snap || snap.isPaused || !pos || pos.data.length < 122) continue;
    if (pos.data.readBigInt64LE(114) !== d.readBigInt64LE(104)) continue;
    const tp = Number(d.readBigUInt64LE(112)) / USDC_PRECISION;
    const sl = Number(d.readBigUInt64LE(120)) / USDC_PRECISION;
    const long = pos.data[72] === 1;
    const px = snap.priceUsd;
    const hit = long ? (tp > 0 && px >= tp) || (sl > 0 && px <= sl) : (tp > 0 && px <= tp) || (sl > 0 && px >= sl);
    if (!hit) continue;
    try {
      const keeperToken = getAssociatedTokenAddressSync(DEVNET_USDC_MINT, keeper.publicKey);
      const tx = new Transaction().add(
        createAssociatedTokenAccountIdempotentInstruction(keeper.publicKey, keeperToken, keeper.publicKey, DEVNET_USDC_MINT),
        buildExecuteTriggerIx({
          keeper: keeper.publicKey,
          owner,
          marketId: market.marketId,
          pythPriceAccount: PYTH_PRICE_ACCOUNTS[market.symbol],
          programId: PERPS_PROGRAM,
        })
      );
      const sig = await sendAndConfirmTransaction(connection, tx, [keeper], { commitment: "confirmed" });
      results.push({ position: position.toBase58(), outcome: sig });
    } catch (err) {
      results.push({ position: position.toBase58(), outcome: err instanceof Error ? err.message.slice(0, 200) : "failed" });
    }
  }

  const resolved: { market: string; outcome: string }[] = [];
  for (const t of terms.values()) {
    if (resolved.length >= MAX_RESOLUTIONS_PER_RUN) break;
    if (t.resolved || t.expiryTs > now || !t.symbol) continue;
    const outcome = await resolveMarket(keeper, t).catch((err: unknown) =>
      err instanceof Error ? err.message.slice(0, 200) : "failed"
    );
    resolved.push({ market: t.market.toBase58(), outcome });
  }
  return Response.json(
    { scanned: orders.length, executed: results, resolved },
    { headers: { "Cache-Control": "no-store" } }
  );
}
