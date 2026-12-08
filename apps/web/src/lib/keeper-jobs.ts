import "server-only";

import {
  createReadOnlyPmAmmClient,
  buildExecuteTriggerIx,
  buildResolveWithPythIx,
  PM_AMM_PROGRAM_ID,
  DEFAULT_FLICK_PERPS_PROGRAM_ID,
  DEVNET_USDC_MINT,
  fetchPythPricesOnChain,
  getMarketAuthorityPda,
  getMarketPda,
  PYTH_PRICE_ACCOUNTS,
  USDC_PRECISION,
} from "@flick/sdk";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { PythSolanaReceiver } from "@pythnetwork/pyth-solana-receiver";
import { ComputeBudgetProgram, Keypair, PublicKey, Transaction, sendAndConfirmTransaction } from "@solana/web3.js";
import bs58 from "bs58";

import { ASSET_SYMBOLS, type AssetSymbol } from "./assets";
import { keypairWallet } from "./keeper";
import { addLiquidity, createMarket, mintUsdc, proposeTerms } from "./market-admin";
import { pushPrices } from "./price-push";
import { polymarketHomeWin, worldQuote } from "./venues";
import { lookupExternal, mirrorCandidates, mirrorMarketId, mirrorName, mirrorSource } from "./external-markets";
import { lookupEvent, SPORTS_MARKET_ID_BASE, sportsEventId, sportsQuestion, upcomingFixtures } from "./sports";
import { PERP_MARKETS } from "./markets";
import { fetchFlickMarkets } from "./pm-markets";
import { fetchResolverTerms, RESOLVER_PROGRAM, type ResolverTerms } from "./resolver";
import { hermesConfig } from "./server-env";
import { getConnection } from "./solana";

/** `sha256("account:TriggerOrder")[0..8]`. */
const TRIGGER_ORDER_DISCRIMINATOR = Buffer.from([236, 61, 42, 190, 152, 12, 106, 116]);
/** 8 disc + owner + position + market + opened_at + tp + sl + bump. */
const TRIGGER_ORDER_SIZE = 8 + 32 * 3 + 8 * 3 + 1;
const PERPS_PROGRAM = new PublicKey(
  process.env.NEXT_PUBLIC_FLICK_PERPS_PROGRAM_ID ?? DEFAULT_FLICK_PERPS_PROGRAM_ID.toBase58()
);

/** Cap on resolutions per keeper run (audit #8). */
const MAX_RESOLUTIONS_PER_RUN = 5;
/** Must match `RESOLUTION_WINDOW_SECS` in `programs/flick_resolver`. */
const RESOLUTION_WINDOW_SECS = 2;
const PM_AMM_PROGRAM = new PublicKey(process.env.NEXT_PUBLIC_PM_AMM_PROGRAM_ID ?? PM_AMM_PROGRAM_ID.toBase58());

/**
 * Settles one expired market: fetches the Pyth update published at its expiry second from Hermes
 * (historical, so this works any time after expiry), posts it through the Pyth receiver
 * (Wormhole-verified) and calls `resolve_with_pyth` against it. Returns signatures or the reason
 * it could not.
 */
export async function resolveMarket(keeper: Keypair, terms: ResolverTerms): Promise<string> {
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

/** Solana RPC caps `getMultipleAccountsInfo` at 100 keys per call; chunk safely preserving indices. */
async function getMultipleAccountsChunked(
  connection: ReturnType<typeof getConnection>,
  keys: readonly PublicKey[]
) {
  const out: (Awaited<ReturnType<typeof connection.getMultipleAccountsInfo>>[number] | null)[] = [];
  for (let i = 0; i < keys.length; i += 100) {
    const slice = keys.slice(i, i + 100);
    const chunk = await connection.getMultipleAccountsInfo(slice);
    out.push(...chunk);
  }
  return out;
}

/** Every live `TriggerOrder`, raw. */
export function fetchTriggerOrders() {
  return getConnection().getProgramAccounts(PERPS_PROGRAM, {
    filters: [
      { dataSize: TRIGGER_ORDER_SIZE },
      { memcmp: { offset: 0, bytes: bs58.encode(TRIGGER_ORDER_DISCRIMINATOR) } },
    ],
  });
}

/**
 * Executes every take-profit / stop-loss order whose price the live on-chain Pyth index has
 * reached. `execute_trigger` is permissionless and pays the caller 0.10 USDC.
 */
export async function executeReachedTriggers(keeper: Keypair): Promise<{ scanned: number; executed: { position: string; outcome: string }[] }> {
  const connection = getConnection();
  const [orders, initialPrices] = await Promise.all([fetchTriggerOrders(), fetchPythPricesOnChain(connection)]);
  // Audit #8: with orders waiting and a devnet Pyth feed stale (>30 s), push fresh verified
  // updates first, so offline TP/SL execution is never starved by devnet's slow feed cadence.
  let prices = initialPrices;
  if (orders.length > 0 && Object.values(prices).some((snap) => snap.isPaused)) {
    const pushed = await pushPrices(true).catch(() => null);
    if (pushed?.body.pushed === true) prices = await fetchPythPricesOnChain(connection);
  }
  const markets = new Map(PERP_MARKETS.map((m) => [getMarketPda(m.marketId, PERPS_PROGRAM)[0].toBase58(), m]));
  const positionInfos = await getMultipleAccountsChunked(
    connection,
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

  return { scanned: orders.length, executed: results };
}

/** Resolves every expired, unresolved Flick market at its expiry price. */
export async function resolveExpiredMarkets(keeper: Keypair): Promise<{ market: string; outcome: string }[]> {
  const now = Math.floor(Date.now() / 1000);
  const terms = await fetchResolverTerms();
  const resolved: { market: string; outcome: string }[] = [];
  for (const t of terms.values()) {
    // Audit #8: bounded per run, and only feeds Flick lists, so spam ResolverConfigs on arbitrary
    // feeds cannot exhaust the function's time or the keeper's SOL.
    if (resolved.length >= MAX_RESOLUTIONS_PER_RUN) break;
    if (t.resolved || t.expiryTs > now || !t.symbol) continue;
    const outcome = await resolveMarket(keeper, t).catch((err: unknown) =>
      err instanceof Error ? err.message.slice(0, 200) : "failed"
    );
    resolved.push({ market: t.market.toBase58(), outcome });
  }
  return resolved;
}

/** Keep this much SOL on the keeper beyond a market's cost, for price pushes and resolutions. */
const KEEPER_SOL_RESERVE = 0.02;
const MARKET_SOL_ON_HAND = 0.06;
const ROLLING_LIQUIDITY_USD = 100;
const HOUR_SECS = 3600;

/** Where rolling markets expire for an asset right now: the next slots far enough away to trade. */
export function rollingSlots(symbol: AssetSymbol, nowSecs: number): number[] {
  const day = 86_400;
  // Daily close at 20:00 UTC, at least 3h out.
  let daily = nowSecs - (nowSecs % day) + 20 * HOUR_SECS;
  while (daily - nowSecs < 3 * HOUR_SECS) daily += day;
  const slots = [daily];
  if (symbol === "SOL" || symbol === "BTC" || symbol === "ETH") {
    // Intraday at the next 4-hour boundary at least 90 minutes out.
    let intraday = nowSecs - (nowSecs % (4 * HOUR_SECS)) + 4 * HOUR_SECS;
    while (intraday - nowSecs < 1.5 * HOUR_SECS) intraday += 4 * HOUR_SECS;
    if (intraday !== daily) slots.unshift(intraday);
  }
  return slots;
}

/**
 * Keeps the feed stocked: creates the first missing rolling market (`rollingSlots`) for any listed
 * asset, so there is always something new to swipe without anyone running a script. One market
 * per call (each takes two confirmed transactions), and only while the keeper keeps its SOL
 * reserve; tops up the keeper's test USDC from the faucet mint authority when it runs low.
 * `ROLLING_MARKETS=off` disables it.
 */
export async function ensureRollingMarkets(keeper: Keypair): Promise<{ created: string | null; reason: string }> {
  if (process.env.ROLLING_MARKETS === "off") return { created: null, reason: "disabled" };
  const connection = getConnection();
  const now = Math.floor(Date.now() / 1000);
  const terms = await fetchResolverTerms();
  const existing = new Set([...terms.values()].filter((t) => !t.resolved).map((t) => `${t.symbol}:${t.expiryTs}`));
  const missing = ASSET_SYMBOLS.flatMap((symbol) =>
    rollingSlots(symbol, now)
      .filter((ts) => !existing.has(`${symbol}:${ts}`))
      .map((ts) => ({ symbol, ts }))
  );
  const next = missing[0];
  if (!next) return { created: null, reason: "stocked" };

  const sol = (await connection.getBalance(keeper.publicKey)) / 1e9;
  if (sol < MARKET_SOL_ON_HAND + KEEPER_SOL_RESERVE) {
    return { created: null, reason: `keeper has ${sol.toFixed(4)} SOL; needs ${MARKET_SOL_ON_HAND + KEEPER_SOL_RESERVE}` };
  }
  const usdc = await connection
    .getTokenAccountBalance(getAssociatedTokenAddressSync(DEVNET_USDC_MINT, keeper.publicKey))
    .then((b) => Number(b.value.amount) / USDC_PRECISION)
    .catch(() => 0);
  if (usdc < ROLLING_LIQUIDITY_USD) {
    if (!process.env.FAUCET_AUTHORITY_SECRET_KEY) return { created: null, reason: "keeper out of USDC" };
    await mintUsdc(keeper.publicKey, 1_000);
  }
  const marketTerms = await proposeTerms(next.symbol, next.ts);
  const result = await createMarket(keeper, marketTerms, ROLLING_LIQUIDITY_USD);
  return { created: result.market, reason: marketTerms.question };
}

/**
 * Fallback opening YES price for "will HOME beat AWAY?" when neither Polymarket nor World prices
 * the match: the long-run share of home wins. Football has
 * draws, so a home win is about 45% (Pollard & Pollard, J. Sports Sciences 2005, on long-run home
 * advantage); NBA home teams win about 58%. pm-AMM then moves with trading.
 */
const HOME_WIN_PRIOR = { football: 0.45, basketball: 0.58, "american football": 0.57, hockey: 0.54 } as const;
const SPORTS_LIQUIDITY_USD = 100;
/** List fixtures this far ahead, and stop creating once kickoff is this close. */
const SPORTS_HORIZON_SECS = 7 * 86_400;
const SPORTS_MIN_LEAD_SECS = 2 * HOUR_SECS;

/** pm-AMM market PDA for a sports event. */
export function sportsMarketPda(idEvent: string): PublicKey {
  const id = BigInt(SPORTS_MARKET_ID_BASE) + BigInt(idEvent);
  return PublicKey.findProgramAddressSync([Buffer.from("market"), u64le(id)], PM_AMM_PROGRAM)[0];
}

function u64le(v: bigint): Buffer {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(v);
  return b;
}

/**
 * Creates the first missing market for an upcoming fixture (`lib/sports.ts`): "will HOME beat
 * AWAY?", trading until kickoff, the keeper as authority (pm-AMM has no oracle; the keeper settles
 * from the final score). Market id = base + TheSportsDB event id, so a fixture never gets two.
 * One per call, under the same SOL reserve as rolling markets. `SPORTS_MARKETS=off` disables it.
 */
export async function ensureSportsMarkets(keeper: Keypair): Promise<{ created: string | null; reason: string }> {
  if (process.env.SPORTS_MARKETS === "off") return { created: null, reason: "disabled" };
  const connection = getConnection();
  const now = Math.floor(Date.now() / 1000);
  const fixtures = (await upcomingFixtures(now)).filter(
    (f) => f.kickoffTs - now >= SPORTS_MIN_LEAD_SECS && f.kickoffTs - now <= SPORTS_HORIZON_SECS
  );
  if (fixtures.length === 0) return { created: null, reason: "no fixtures" };
  const infos = await getMultipleAccountsChunked(
    connection,
    fixtures.map((f) => sportsMarketPda(f.idEvent))
  );
  const next = fixtures.find((_, i) => !infos[i]);
  if (!next) return { created: null, reason: "stocked" };

  const sol = (await connection.getBalance(keeper.publicKey)) / 1e9;
  if (sol < MARKET_SOL_ON_HAND + KEEPER_SOL_RESERVE) {
    return { created: null, reason: `keeper has ${sol.toFixed(4)} SOL; needs ${MARKET_SOL_ON_HAND + KEEPER_SOL_RESERVE}` };
  }
  const usdc = await connection
    .getTokenAccountBalance(getAssociatedTokenAddressSync(DEVNET_USDC_MINT, keeper.publicKey))
    .then((b) => Number(b.value.amount) / USDC_PRECISION)
    .catch(() => 0);
  if (usdc < SPORTS_LIQUIDITY_USD) {
    if (!process.env.FAUCET_AUTHORITY_SECRET_KEY) return { created: null, reason: "keeper out of USDC" };
    await mintUsdc(keeper.publicKey, 1_000);
  }

  // Open where the real market is: Polymarket's home-win price, else World's, else the long-run
  // home-win share for the sport. Clamped to 1–99% as pm-AMM requires.
  const live =
    (await polymarketHomeWin(next.home, next.away, next.kickoffTs).catch(() => null)) ??
    (await worldQuote(sportsQuestion(next), next.home).catch(() => null));
  const opening = live?.yes ?? HOME_WIN_PRIOR[next.sport];
  const pm = await createReadOnlyPmAmmClient(connection, PM_AMM_PROGRAM, DEVNET_USDC_MINT);
  const create = await pm.ix.initializeMarket({
    authority: keeper.publicKey,
    marketId: BigInt(SPORTS_MARKET_ID_BASE) + BigInt(next.idEvent),
    endTs: next.kickoffTs,
    name: sportsQuestion(next),
    initialPriceBps: Math.min(9_900, Math.max(100, Math.round(opening * 10_000))),
  });
  await sendAndConfirmTransaction(
    connection,
    new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 }), create),
    [keeper],
    { commitment: "confirmed" }
  );
  const market = sportsMarketPda(next.idEvent);
  await addLiquidity(keeper, market, SPORTS_LIQUIDITY_USD);
  return { created: market.toBase58(), reason: sportsQuestion(next) };
}

/**
 * Settles every expired sports market this keeper created once TheSportsDB reports a final
 * score: YES if the home team won, NO on a draw or an away win. Postponed or unfinished matches
 * stay open until a result exists.
 */
export async function resolveSportsMarkets(keeper: Keypair): Promise<{ market: string; outcome: string }[]> {
  const connection = getConnection();
  const now = Math.floor(Date.now() / 1000);
  const mine = (await fetchFlickMarkets()).filter(
    (m) =>
      m.account.authority.equals(keeper.publicKey) &&
      !m.account.resolved &&
      Number(m.account.endTs.toString()) <= now &&
      sportsEventId(BigInt(m.account.marketId.toString())) !== null
  );
  if (mine.length === 0) return [];
  const pm = await createReadOnlyPmAmmClient(connection, PM_AMM_PROGRAM, DEVNET_USDC_MINT);
  const out: { market: string; outcome: string }[] = [];
  let attempted = 0;
  for (const m of mine) {
    if (attempted >= MAX_RESOLUTIONS_PER_RUN) break;
    const idEvent = sportsEventId(BigInt(m.account.marketId.toString()))!;
    const ev = await lookupEvent(idEvent);
    if (!ev?.finished || ev.homeScore === null || ev.awayScore === null) {
      out.push({ market: m.publicKey.toBase58(), outcome: `waiting for a final score (${ev?.status ?? "unknown"})` });
      continue;
    }
    attempted++;
    const side = ev.homeScore > ev.awayScore ? "yes" : "no";
    try {
      const ix = await pm.ix.resolveMarket({ signer: keeper.publicKey, market: m.publicKey, side });
      const sig = await sendAndConfirmTransaction(connection, new Transaction().add(ix), [keeper], { commitment: "confirmed" });
      out.push({ market: m.publicKey.toBase58(), outcome: `${side} (${ev.homeScore}-${ev.awayScore}) ${sig}` });
    } catch (err) {
      out.push({ market: m.publicKey.toBase58(), outcome: err instanceof Error ? err.message.slice(0, 200) : "failed" });
    }
  }
  return out;
}

const MIRROR_LIQUIDITY_USD = 100;
/** Mirrored markets created per keeper round at most, so the feed fills in minutes, not hours. */
const MIRRORS_PER_ROUND = 4;
/** No new mirror in a source's category once this many of its candidates are already live. */
const MAX_LIVE_PER_CATEGORY = 4;
/** Stop creating mirrors once a round has spent this long, leaving time for the other jobs. */
const MIRROR_BUDGET_MS = 22_000;

/** pm-AMM market PDA for a mirrored market id (`mirrorMarketId`). */
export function mirrorMarketPda(marketId: bigint): PublicKey {
  return PublicKey.findProgramAddressSync([Buffer.from("market"), u64le(marketId)], PM_AMM_PROGRAM)[0];
}

/**
 * Mirrors up to four not-yet-mirrored World, Polymarket or Panta candidates
 * (`lib/external-markets.ts`) per call as pm-AMM markets: same question and end date, opening at
 * the source's price, the keeper as authority. Categories with no live mirror come first, so
 * the feed gets breadth before depth. Each creation keeps the SOL reserve, and the loop stops
 * after 22 s. `MIRROR_MARKETS=off` disables it.
 */
export async function ensureMirrorMarkets(keeper: Keypair): Promise<{ created: string | null; reason: string }> {
  if (process.env.MIRROR_MARKETS === "off") return { created: null, reason: "disabled" };
  const started = Date.now();
  const connection = getConnection();
  const now = Math.floor(Date.now() / 1000);
  const candidates = await mirrorCandidates(now);
  if (candidates.length === 0) return { created: null, reason: "no candidates" };
  const infos = await getMultipleAccountsChunked(
    connection,
    candidates.map((c) => mirrorMarketPda(mirrorMarketId(c)))
  );
  // Prefer categories with no live mirror yet, so the feed gets breadth before depth; candidates
  // arrive World first, then Polymarket, then Panta.
  // Live mirrors per source and category: a full category gets no more, which bounds how many
  // markets the keeper creates (rent, liquidity) and how much the feed has to read.
  const liveCount = new Map<string, number>();
  candidates.forEach((c, i) => {
    if (infos[i]) liveCount.set(`${c.source}:${c.category}`, (liveCount.get(`${c.source}:${c.category}`) ?? 0) + 1);
  });
  const missing = candidates.filter((c, i) => !infos[i] && (liveCount.get(`${c.source}:${c.category}`) ?? 0) < MAX_LIVE_PER_CATEGORY);
  const queue = [...missing.filter((c) => !liveCount.has(`${c.source}:${c.category}`)), ...missing.filter((c) => liveCount.has(`${c.source}:${c.category}`))];
  if (queue.length === 0) return { created: null, reason: "stocked" };

  const pm = await createReadOnlyPmAmmClient(connection, PM_AMM_PROGRAM, DEVNET_USDC_MINT);
  const created: string[] = [];
  const seen = new Set<string>();
  for (const next of queue) {
    if (created.length >= MIRRORS_PER_ROUND || Date.now() - started > MIRROR_BUDGET_MS) break;
    const id = mirrorMarketId(next).toString();
    if (seen.has(id)) continue;
    seen.add(id);
    const sol = (await connection.getBalance(keeper.publicKey)) / 1e9;
    if (sol < MARKET_SOL_ON_HAND + KEEPER_SOL_RESERVE) {
      return { created: created.join(",") || null, reason: `keeper has ${sol.toFixed(4)} SOL; needs ${MARKET_SOL_ON_HAND + KEEPER_SOL_RESERVE}` };
    }
    const usdc = await connection
      .getTokenAccountBalance(getAssociatedTokenAddressSync(DEVNET_USDC_MINT, keeper.publicKey))
      .then((bal) => Number(bal.value.amount) / USDC_PRECISION)
      .catch(() => 0);
    if (usdc < MIRROR_LIQUIDITY_USD) {
      if (!process.env.FAUCET_AUTHORITY_SECRET_KEY) return { created: created.join(",") || null, reason: "keeper out of USDC" };
      await mintUsdc(keeper.publicKey, 1_000);
    }
    try {
      const create = await pm.ix.initializeMarket({
        authority: keeper.publicKey,
        marketId: mirrorMarketId(next),
        endTs: next.endTs,
        name: mirrorName(next),
        initialPriceBps: Math.min(9_900, Math.max(100, Math.round(next.yes * 10_000))),
      });
      await sendAndConfirmTransaction(
        connection,
        new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 }), create),
        [keeper],
        { commitment: "confirmed" }
      );
      const market = mirrorMarketPda(mirrorMarketId(next));
      await addLiquidity(keeper, market, MIRROR_LIQUIDITY_USD);
      created.push(market.toBase58());
    } catch {
      // One market failing (a name the program rejects, a race with another round) must not stop the rest.
    }
  }
  return { created: created.join(",") || null, reason: `created ${created.length} of ${queue.length} missing` };
}

/** Settles expired mirrored markets once their source has resolved them (same side as the source). */
export async function resolveMirrorMarkets(keeper: Keypair): Promise<{ market: string; outcome: string }[]> {
  const connection = getConnection();
  const now = Math.floor(Date.now() / 1000);
  const mine = (await fetchFlickMarkets()).filter(
    (m) =>
      m.account.authority.equals(keeper.publicKey) &&
      !m.account.resolved &&
      Number(m.account.endTs.toString()) <= now &&
      mirrorSource(BigInt(m.account.marketId.toString())) !== null
  );
  if (mine.length === 0) return [];
  const pm = await createReadOnlyPmAmmClient(connection, PM_AMM_PROGRAM, DEVNET_USDC_MINT);
  const out: { market: string; outcome: string }[] = [];
  let attempted = 0;
  for (const m of mine) {
    if (attempted >= MAX_RESOLUTIONS_PER_RUN) break;
    const from = mirrorSource(BigInt(m.account.marketId.toString()))!;
    const src = await lookupExternal(from.source, from.key, "world");
    if (!src?.winner) {
      out.push({ market: m.publicKey.toBase58(), outcome: `waiting for ${from.source} to resolve` });
      continue;
    }
    attempted++;
    try {
      const ix = await pm.ix.resolveMarket({ signer: keeper.publicKey, market: m.publicKey, side: src.winner });
      const sig = await sendAndConfirmTransaction(connection, new Transaction().add(ix), [keeper], { commitment: "confirmed" });
      out.push({ market: m.publicKey.toBase58(), outcome: `${src.winner} ${sig}` });
    } catch (err) {
      out.push({ market: m.publicKey.toBase58(), outcome: err instanceof Error ? err.message.slice(0, 200) : "failed" });
    }
  }
  return out;
}

/** Idempotent ATA creations per transaction (each ≈ 25k CU, well inside one transaction). */
const FEE_ACCOUNTS_PER_TX = 5;
/** Fee accounts created per round at most (≈ 0.002 SOL rent each). */
const MAX_FEE_ACCOUNTS_PER_RUN = 15;

/**
 * Creates the market creator's USDC account wherever it is missing on a live market. pm-AMM's
 * `swap` pays half its 2% fee to `creator_usdc`, the USDC associated token account of the
 * market's authority, and aborts with `AccountNotInitialized` (3012) when that account does not
 * exist. For `flick_resolver` markets the authority is the resolver's keyless PDA, so nobody
 * creates it by trading; without this every buy on those markets fails. Creating an associated
 * token account is permissionless and idempotent, so the keeper pays the rent once per market.
 */
export async function ensureCreatorFeeAccounts(keeper: Keypair): Promise<{ created: string[] }> {
  const connection = getConnection();
  const sol = (await connection.getBalance(keeper.publicKey)) / 1e9;
  if (sol < KEEPER_SOL_RESERVE + 0.01) return { created: [] };
  const now = Math.floor(Date.now() / 1000);
  const live = (await fetchFlickMarkets()).filter(
    (m) =>
      !m.account.resolved &&
      Number(m.account.endTs.toString()) > now &&
      m.account.collateralMint.equals(DEVNET_USDC_MINT) &&
      BigInt(m.account.lZero.toString()) > 0n &&
      // Audit #10: only fund ATAs for Flick's own keeper or keyless flick_resolver PDAs so third
      // parties cannot create dummy markets and close our keeper-funded ATAs to steal SOL rent.
      (m.account.authority.equals(keeper.publicKey) ||
        m.account.authority.equals(getMarketAuthorityPda(m.publicKey, RESOLVER_PROGRAM)[0]))
  );
  const owners = [...new Map(live.map((m) => [m.account.authority.toBase58(), m.account.authority])).values()];
  const atas = owners.map((o) => getAssociatedTokenAddressSync(DEVNET_USDC_MINT, o, true));
  const infos = await getMultipleAccountsChunked(connection, atas);
  const missing = owners.filter((_, i) => !infos[i]).slice(0, MAX_FEE_ACCOUNTS_PER_RUN);
  const created: string[] = [];
  for (let i = 0; i < missing.length; i += FEE_ACCOUNTS_PER_TX) {
    const batch = missing.slice(i, i + FEE_ACCOUNTS_PER_TX);
    const tx = new Transaction().add(
      ...batch.map((owner) =>
        createAssociatedTokenAccountIdempotentInstruction(
          keeper.publicKey,
          getAssociatedTokenAddressSync(DEVNET_USDC_MINT, owner, true),
          owner,
          DEVNET_USDC_MINT
        )
      )
    );
    await sendAndConfirmTransaction(connection, tx, [keeper], { commitment: "confirmed" });
    created.push(...batch.map((o) => o.toBase58()));
  }
  return { created };
}
