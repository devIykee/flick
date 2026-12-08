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

/** True when a prediction market has resolved against the user's side (worthless shares, claimable for $0). */
export function isLostPosition(p: Pick<PositionItem, "kind" | "resolved" | "canClaim">): boolean {
  return p.kind === "predict" && Boolean(p.resolved) && !p.canClaim;
}

type PmAmmClient = Awaited<ReturnType<typeof createReadOnlyPmAmmClient>>;

let client: Promise<PmAmmClient> | undefined;
/** Derived addresses never change; deriving them is pure-JS curve math, so do it once per pair. */
const MAX_ATA_CACHE = 500;
const ataCache = new Map<string, { yes: PublicKey; no: PublicKey }>();

function atas(pm: PmAmmClient, market: PublicKey, owner: PublicKey) {
  const key = `${owner.toBase58()}:${market.toBase58()}`;
  let hit = ataCache.get(key);
  if (!hit) {
    if (ataCache.size >= MAX_ATA_CACHE) {
      const oldest = ataCache.keys().next().value;
      if (oldest !== undefined) ataCache.delete(oldest);
    }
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
 * `fetchOpenPredictionPositions`.
 *
 * Reads the user's YES/NO ATA balances first in Solana-safe chunks of 100 accounts, then fetches
 * full market state *only* for the handful of markets where the user holds a non-zero balance
 * (>95% fewer browser RPC requests and immune to Solana's 100-account `getMultipleAccountsInfo` cap).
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
  const ataKeys = markets.flatMap((m) => {
    const pair = atas(pm, m, owner);
    return [pair.yes, pair.no];
  });

  // Chunk into batches of 100 (Solana RPC hard limit) and pad failed chunks to preserve alignment.
  const balances: (Awaited<ReturnType<Connection["getMultipleAccountsInfo"]>>[number] | null)[] = [];
  for (let i = 0; i < ataKeys.length; i += 100) {
    const slice = ataKeys.slice(i, i + 100);
    const chunk = await connection.getMultipleAccountsInfo(slice).catch(() => slice.map(() => null));
    balances.push(...chunk);
  }

  // SPL token account amount: u64 LE at byte 64.
  const amount = (k: number) => {
    const info = balances[k];
    return info && info.data.length >= 72 ? Number(info.data.readBigUInt64LE(64)) : 0;
  };

  const held: { market: PublicKey; yesRaw: number; noRaw: number }[] = [];
  markets.forEach((market, i) => {
    const yesRaw = amount(i * 2);
    const noRaw = amount(i * 2 + 1);
    if (yesRaw > 0 || noRaw > 0) held.push({ market, yesRaw, noRaw });
  });
  if (held.length === 0) return [];

  const accounts = await Promise.all(held.map((h) => pm.fetchMarket(h.market).catch(() => null)));
  const out: PositionItem[] = [];
  const now = Date.now() / 1000;

  held.forEach(({ market, yesRaw, noRaw }, i) => {
    const m = accounts[i];
    if (!m) return;
    const name = Buffer.from(m.name).toString("utf8").replace(/\0+$/, "").trim() || market.toBase58().slice(0, 8);
    const resolved = Boolean(m.resolved);
    // winning_side: 1 = yes, 2 = no.
    const ws = Number(m.winningSide);
    const prob = resolved ? null : probYesFromReserves(m, now);
    const info = { endTs: Number(m.endTs.toString()), probYes: prob !== null && Number.isFinite(prob) ? prob : null };
    for (const [side, raw, won] of [
      ["yes", yesRaw, ws === 1],
      ["no", noRaw, ws === 2],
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
