import { createReadOnlyPmAmmClient, DEVNET_USDC_MINT, PM_AMM_PROGRAM_ID, USDC_PRECISION } from "@flick/sdk";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { PublicKey, type Connection } from "@solana/web3.js";

import type { OpenPositionItem } from "./flick";
import { probYesFromReserves } from "./prediction-price";

/** A position row plus, for predictions, the market's live terms for the details view. */
export type PositionItem = OpenPositionItem & {
  market?: {
    /** pm-AMM `end_ts`, Unix seconds. */
    endTs: number;
    /** YES price from reserves now; null once resolved or unpriceable. */
    probYes: number | null;
  };
};

type PmAmmClient = Awaited<ReturnType<typeof createReadOnlyPmAmmClient>>;

let client: Promise<PmAmmClient> | undefined;
/** Derived addresses never change; deriving them is pure-JS curve math, so do it once per pair. */
const ataCache = new Map<string, { yes: PublicKey; no: PublicKey }>();

function atas(pm: PmAmmClient, market: PublicKey, owner: PublicKey) {
  const key = `${owner.toBase58()}:${market.toBase58()}`;
  let hit = ataCache.get(key);
  if (!hit) {
    hit = {
      yes: getAssociatedTokenAddressSync(pm.yesMint(market), owner),
      no: getAssociatedTokenAddressSync(pm.noMint(market), owner),
    };
    ataCache.set(key, hit);
  }
  return hit;
}

/**
 * YES/NO holdings for the given Flick markets, in the same row shape as `lib/flick.ts`'s
 * `fetchOpenPredictionPositions`. That helper scans every market on the shared pm-AMM program
 * (~10k accounts, ~4.5 MB) and decoding it froze the main thread for ~1s on every poll; here the
 * server supplies the Flick market list and the browser reads only those.
 */
export async function fetchPredictionPositions(
  connection: Connection,
  owner: PublicKey,
  marketPdas: readonly string[]
): Promise<PositionItem[]> {
  if (marketPdas.length === 0) return [];
  client ??= createReadOnlyPmAmmClient(connection, PM_AMM_PROGRAM_ID, DEVNET_USDC_MINT);
  const pm = await client;
  const markets = marketPdas.map((p) => new PublicKey(p));
  const [accounts, balances] = await Promise.all([
    Promise.all(markets.map((m) => pm.fetchMarket(m))),
    connection.getMultipleAccountsInfo(markets.flatMap((m) => [atas(pm, m, owner).yes, atas(pm, m, owner).no])),
  ]);

  const out: PositionItem[] = [];
  const now = Date.now() / 1000;
  markets.forEach((market, i) => {
    const m = accounts[i];
    if (!m) return;
    // SPL token account amount: u64 LE at byte 64.
    const amount = (k: number) => {
      const info = balances[k];
      return info && info.data.length >= 72 ? Number(info.data.readBigUInt64LE(64)) : 0;
    };
    const name = Buffer.from(m.name).toString("utf8").replace(/\0+$/, "").trim() || market.toBase58().slice(0, 8);
    const resolved = Boolean(m.resolved);
    // winning_side: 1 = yes, 2 = no.
    const ws = Number(m.winningSide);
    const prob = resolved ? null : probYesFromReserves(m, now);
    const info = { endTs: Number(m.endTs.toString()), probYes: prob !== null && Number.isFinite(prob) ? prob : null };
    for (const [side, raw, won] of [
      ["yes", amount(i * 2), ws === 1],
      ["no", amount(i * 2 + 1), ws === 2],
    ] as const) {
      if (raw <= 0) continue;
      out.push({
        id: `pred-${side}-${market.toBase58().slice(0, 8)}`,
        kind: "predict",
        title: name,
        side,
        sizeUsd: raw / USDC_PRECISION,
        pnlUsd: resolved && won ? raw / USDC_PRECISION : 0,
        pmAmmMarketPda: market.toBase58(),
        resolved,
        canClaim: resolved && won,
        market: info,
      });
    }
  });
  return out;
}
