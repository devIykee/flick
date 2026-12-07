import "server-only";

import type { Keypair } from "@solana/web3.js";

import {
  ensureCreatorFeeAccounts,
  ensureMirrorMarkets,
  ensureRollingMarkets,
  ensureSportsMarkets,
  executeReachedTriggers,
  resolveExpiredMarkets,
  resolveMirrorMarkets,
  resolveSportsMarkets,
} from "./keeper-jobs";
import { keeperKeypair } from "./keeper";

/** Creation stops once a round has run this long, so it ends inside the 60 s function limit. */
const CREATE_BUDGET_MS = 30_000;
/** Feed traffic starts at most one background round per instance this often. */
const AMBIENT_INTERVAL_MS = 4 * 60_000;

type Created = { created: string | null; reason: string };
const failed = (err: unknown): Created => ({ created: null, reason: err instanceof Error ? err.message.slice(0, 200) : "failed" });
const deferred: Created = { created: null, reason: "deferred to next run" };

/**
 * One keeper round: execute reached TP/SL orders, settle expired price, sports and mirrored
 * markets, then create up to one market of each kind, real-world questions first (Polymarket /
 * Panta, then a sports fixture, then a rolling price market), so the feed gains variety rather
 * than only refilling price slots, and finally create any missing creator fee account so every
 * live market can be traded. Every creation keeps the keeper's SOL reserve.
 */
export async function runKeeperRound(keeper: Keypair) {
  const started = Date.now();
  const triggers = await executeReachedTriggers(keeper);
  const resolved = await resolveExpiredMarkets(keeper).catch(() => []);
  const sportsResolved = await resolveSportsMarkets(keeper).catch(() => []);
  const mirrorResolved = await resolveMirrorMarkets(keeper).catch(() => []);
  const inBudget = () => Date.now() - started < CREATE_BUDGET_MS;
  const world = inBudget() ? await ensureMirrorMarkets(keeper).catch(failed) : deferred;
  const sports = inBudget() ? await ensureSportsMarkets(keeper).catch(failed) : deferred;
  const rolling = inBudget() ? await ensureRollingMarkets(keeper).catch(failed) : deferred;
  // Last, so markets created this round can be traded straight away (see ensureCreatorFeeAccounts).
  const feeAccounts = await ensureCreatorFeeAccounts(keeper).catch((err: unknown) => ({
    created: [] as string[],
    error: err instanceof Error ? err.message.slice(0, 200) : "failed",
  }));
  return { ...triggers, resolved, sportsResolved, mirrorResolved, world, sports, rolling, feeAccounts };
}

let lastAmbient = 0;
let running = false;

/**
 * Runs a keeper round in the background when this instance has not run one for four minutes.
 * Called after `/api/feed` responds, so markets keep flowing while people use the app even if the
 * scheduled caller (`.github/workflows/keeper.yml`) is not set up. Overlapping calls are dropped.
 */
export async function ambientKeeperRound(): Promise<void> {
  const keeper = keeperKeypair();
  if (!keeper || running || Date.now() - lastAmbient < AMBIENT_INTERVAL_MS) return;
  running = true;
  lastAmbient = Date.now();
  try {
    await runKeeperRound(keeper);
  } catch {
    // The next round retries; a failed round never affects the feed response.
  } finally {
    running = false;
  }
}
