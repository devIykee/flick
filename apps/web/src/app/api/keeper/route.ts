import {
  buildExecuteTriggerIx,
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
import { Keypair, PublicKey, Transaction, sendAndConfirmTransaction } from "@solana/web3.js";
import bs58 from "bs58";

import { PERP_MARKETS } from "@/lib/markets";
import { getConnection } from "@/lib/solana";

export const dynamic = "force-dynamic";

/** `sha256("account:TriggerOrder")[0..8]`. */
const TRIGGER_ORDER_DISCRIMINATOR = Buffer.from([236, 61, 42, 190, 152, 12, 106, 116]);
/** 8 disc + owner + position + market + opened_at + tp + sl + bump. */
const TRIGGER_ORDER_SIZE = 8 + 32 * 3 + 8 * 3 + 1;
const PERPS_PROGRAM = new PublicKey(
  process.env.NEXT_PUBLIC_FLICK_PERPS_PROGRAM_ID ?? DEFAULT_FLICK_PERPS_PROGRAM_ID.toBase58()
);

function keeperKeypair(): Keypair | null {
  const raw = process.env.KEEPER_SECRET_KEY;
  if (!raw) return null;
  try {
    return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(raw) as number[]));
  } catch {
    return null;
  }
}

/**
 * Executes every take-profit / stop-loss order whose price the live on-chain Pyth index has
 * reached. `execute_trigger` is permissionless and pays the caller 0.10 USDC, so this keeps
 * orders working while their owners are offline. Call it every minute from any scheduler with
 * `Authorization: Bearer $CRON_SECRET`.
 */
export async function GET(req: Request): Promise<Response> {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }
  const keeper = keeperKeypair();
  if (!keeper) return Response.json({ error: "KEEPER_SECRET_KEY not set" }, { status: 500 });

  const connection = getConnection();
  const [orders, prices] = await Promise.all([
    connection.getProgramAccounts(PERPS_PROGRAM, {
      filters: [
        { dataSize: TRIGGER_ORDER_SIZE },
        { memcmp: { offset: 0, bytes: bs58.encode(TRIGGER_ORDER_DISCRIMINATOR) } },
      ],
    }),
    fetchPythPricesOnChain(connection),
  ]);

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
  return Response.json({ scanned: orders.length, executed: results }, { headers: { "Cache-Control": "no-store" } });
}
