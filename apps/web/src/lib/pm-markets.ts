import "server-only";

import { createReadOnlyPmAmmClient, DEVNET_USDC_MINT, PM_AMM_PROGRAM_ID } from "@flick/sdk";
import { PublicKey } from "@solana/web3.js";

import { getConnection } from "./solana";

const PM_AMM_PROGRAM = new PublicKey(process.env.NEXT_PUBLIC_PM_AMM_PROGRAM_ID ?? PM_AMM_PROGRAM_ID.toBase58());
const USDC_MINT = new PublicKey(process.env.NEXT_PUBLIC_USDC_MINT ?? DEVNET_USDC_MINT.toBase58());

/**
 * Byte offset of `collateral_mint: Pubkey` inside `$PREDICT` pm-AMM `Market` accounts:
 * 8-byte Anchor discriminator + 8-byte `market_id: u64` + 32-byte `authority: Pubkey` = 48.
 * Filtering server-side via Solana `memcmp` downloads only Flick's ~130 USDC markets (~50 KB,
 * ~160 ms) instead of scanning all 20,000+ accounts (~4.5 MB, 3–5 s) on the shared devnet program.
 */
export const MARKET_COLLATERAL_MINT_OFFSET = 48;

type PmClient = Awaited<ReturnType<typeof createReadOnlyPmAmmClient>>;
export type FlickPmMarket = Awaited<ReturnType<PmClient["fetchAllMarkets"]>>[number];

const TTL_MS = 12_000;
let cached: { at: number; markets: FlickPmMarket[] } | null = null;
let inflight: Promise<FlickPmMarket[]> | null = null;
let clientPromise: Promise<PmClient> | null = null;

export function getFlickPmClient(): Promise<PmClient> {
  clientPromise ??= createReadOnlyPmAmmClient(getConnection(), PM_AMM_PROGRAM, USDC_MINT).catch((err) => {
    clientPromise = null;
    throw err;
  });
  return clientPromise;
}

/**
 * Fetches all `$PREDICT` pm-AMM markets collateralized by Flick's USDC mint using an indexed
 * `memcmp` filter + 12 s shared server cache and in-flight coalescing across `/api/feed`,
 * `/api/stats`, `/api/leaderboard`, `/api/trader`, `/api/admin/status`, and keeper jobs.
 */
export async function fetchFlickMarkets(force = false): Promise<FlickPmMarket[]> {
  if (!force && cached && Date.now() - cached.at < TTL_MS) {
    return cached.markets;
  }
  if (!force && inflight) return inflight;

  const load = async (): Promise<FlickPmMarket[]> => {
    const pm = await getFlickPmClient();
    // `@pm-amm/sdk`'s .d.ts narrows `all()` filters to `{ dataSize }[]`, though at runtime
    // `pm.accounts.market` is Anchor's `AccountClient` which accepts full `GetProgramAccountsFilter[]`.
    const filters = [
      { memcmp: { offset: MARKET_COLLATERAL_MINT_OFFSET, bytes: USDC_MINT.toBase58() } },
    ] as unknown as Parameters<typeof pm.accounts.market.all>[0];
    const raw = await pm.accounts.market.all(filters);
    const markets = raw.filter((m) => m.account.collateralMint.equals(USDC_MINT));
    if (markets.length > 0 || !cached) {
      cached = { at: Date.now(), markets };
    }
    return markets;
  };

  const p = load().finally(() => {
    if (inflight === p) inflight = null;
  });
  inflight = p;
  return p;
}

export function invalidateFlickMarketsCache(): void {
  cached = null;
}
