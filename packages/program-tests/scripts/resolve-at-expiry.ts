/**
 * Resolves a Flick prediction market at its expiry price.
 *
 * `flick_resolver::resolve_with_pyth` only accepts a verified Pyth update published in
 * `[expiry, expiry + 2s]`. This fetches that update from Hermes (historical, so it works any
 * time after expiry), posts it through the Pyth receiver (Wormhole-verified, Full), and calls
 * `resolve_with_pyth` against the posted account in the same transaction batch.
 *
 * Usage:
 *   PYTH_API_KEY=... KEEPER_KEYPAIR=~/.config/solana/id.json \
 *   pnpm --filter @flick/program-tests exec tsx scripts/resolve-at-expiry.ts <pm-amm market PDA>
 */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";

import { Wallet } from "@coral-xyz/anchor";
import { PythSolanaReceiver } from "@pythnetwork/pyth-solana-receiver";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";

import {
  DEFAULT_FLICK_RESOLVER_PROGRAM_ID,
  PM_AMM_PROGRAM_ID,
  PYTH_HERMES_URL,
  buildResolveWithPythIx,
  getResolverConfigPda,
} from "@flick/sdk";

/** Must match `RESOLUTION_WINDOW_SECS` in `programs/flick_resolver`. */
const RESOLUTION_WINDOW_SECS = 2;

async function main() {
  const marketArg = process.argv[2];
  const apiKey = process.env.PYTH_API_KEY;
  if (!marketArg || !apiKey) throw new Error("usage: PYTH_API_KEY=... tsx scripts/resolve-at-expiry.ts <market PDA>");
  const market = new PublicKey(marketArg);
  const connection = new Connection(process.env.NEXT_PUBLIC_SOLANA_RPC_URL ?? "https://api.devnet.solana.com", "confirmed");
  const keyPath = (process.env.KEEPER_KEYPAIR ?? "~/.config/solana/id.json").replace(/^~/, homedir());
  const keeper = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(keyPath, "utf8")) as number[]));

  // ResolverConfig: 8 disc, pm_amm_market (8..40), pyth_feed_id (40..72), strike (72), expiry (80), resolved (88).
  const [configPda] = getResolverConfigPda(market, DEFAULT_FLICK_RESOLVER_PROGRAM_ID);
  const config = await connection.getAccountInfo(configPda);
  if (!config) throw new Error(`no ResolverConfig for ${market.toBase58()}`);
  const feedId = config.data.subarray(40, 72).toString("hex");
  const expiry = Number(config.data.readBigInt64LE(80));
  if (config.data[88] === 1) return console.log("already resolved");
  if (Date.now() / 1000 < expiry) throw new Error(`not expired: expiry ${new Date(expiry * 1000).toISOString()}`);

  // Hermes returns the first update published at or after the requested second.
  const res = await fetch(`${PYTH_HERMES_URL}/v2/updates/price/${expiry}?ids[]=${feedId}&encoding=base64&parsed=true`, {
    headers: { Authorization: `Bearer ${apiKey}` },
  });
  if (!res.ok) throw new Error(`Hermes ${res.status}`);
  const body = (await res.json()) as { binary: { data: string[] }; parsed: { price: { publish_time: number } }[] };
  const publishTime = body.parsed[0]?.price.publish_time ?? 0;
  if (publishTime < expiry || publishTime > expiry + RESOLUTION_WINDOW_SECS) {
    throw new Error(`Hermes update at ${publishTime} is outside [${expiry}, ${expiry + RESOLUTION_WINDOW_SECS}]`);
  }

  const receiver = new PythSolanaReceiver({ connection, wallet: new Wallet(keeper) });
  const builder = receiver.newTransactionBuilder({ closeUpdateAccounts: true });
  await builder.addPostPriceUpdates(body.binary.data);
  await builder.addPriceConsumerInstructions(async (getPriceUpdateAccount) => [
    {
      instruction: buildResolveWithPythIx(
        market,
        getPriceUpdateAccount(`0x${feedId}`),
        DEFAULT_FLICK_RESOLVER_PROGRAM_ID,
        PM_AMM_PROGRAM_ID
      ),
      signers: [],
    },
  ]);
  const txs = await builder.buildVersionedTransactions({ computeUnitPriceMicroLamports: 50_000 });
  const sigs = await receiver.provider.sendAll(txs, { skipPreflight: false });
  console.log(`resolved ${market.toBase58()} at the ${publishTime} update:`, sigs);
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
