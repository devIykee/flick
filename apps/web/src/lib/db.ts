import "server-only";

import { neon, type NeonQueryFunction } from "@neondatabase/serverless";

/**
 * Resolves the Neon / Vercel Postgres connection string across all standard env names
 * injected by the Vercel Neon Marketplace integration (`DATABASE_URL`, `POSTGRES_URL`, `NEON_DATABASE_URL`).
 */
export function getDatabaseUrl(): string | null {
  const url = (
    process.env.DATABASE_URL ||
    process.env.POSTGRES_URL ||
    process.env.NEON_DATABASE_URL ||
    ""
  ).trim();
  return url || null;
}

export function isDbConfigured(): boolean {
  return getDatabaseUrl() !== null;
}

let sqlClient: NeonQueryFunction<false, false> | null = null;
let schemaReady = false;
let schemaPromise: Promise<void> | null = null;

function getSql(): NeonQueryFunction<false, false> {
  if (sqlClient) return sqlClient;
  const url = getDatabaseUrl();
  if (!url) throw new Error("DATABASE_URL is not configured");
  sqlClient = neon(url);
  return sqlClient;
}

/**
 * Idempotently creates all Flick Postgres tables once per serverless instance so connecting
 * Neon in Vercel Storage works with zero manual SQL migrations.
 */
export async function ensureSchema(): Promise<void> {
  if (schemaReady) return;
  if (schemaPromise) return schemaPromise;
  const sql = getSql();
  schemaPromise = (async () => {
    await sql`
      CREATE TABLE IF NOT EXISTS handles (
        wallet TEXT PRIMARY KEY,
        handle TEXT UNIQUE NOT NULL,
        tx_signature TEXT,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `;
    await sql`
      CREATE TABLE IF NOT EXISTS community_approvals (
        market_pda TEXT PRIMARY KEY,
        approved BOOLEAN NOT NULL,
        memo_signature TEXT,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `;
    await sql`
      CREATE TABLE IF NOT EXISTS admin_activity (
        id BIGSERIAL PRIMARY KEY,
        action TEXT NOT NULL,
        ok BOOLEAN NOT NULL,
        summary TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `;
    await sql`
      CREATE TABLE IF NOT EXISTS user_follows (
        follower_wallet TEXT NOT NULL,
        target_wallet TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (follower_wallet, target_wallet)
      )
    `;
    schemaReady = true;
  })().finally(() => {
    schemaPromise = null;
  });
  return schemaPromise;
}

export async function dbFetchHandles(): Promise<{
  byWallet: Record<string, string>;
  byHandle: Record<string, string>;
}> {
  await ensureSchema();
  const sql = getSql();
  const rows = (await sql`SELECT wallet, handle FROM handles`) as { wallet: string; handle: string }[];
  const byWallet: Record<string, string> = {};
  const byHandle: Record<string, string> = {};
  for (const r of rows) {
    byWallet[r.wallet] = r.handle;
    byHandle[r.handle] = r.wallet;
  }
  return { byWallet, byHandle };
}

/**
 * Atomically claims or renames a handle for `wallet`.
 * Database `UNIQUE(handle)` prevents any two wallets from ever owning the same handle, and
 * `PRIMARY KEY(wallet)` prevents a wallet from creating duplicate rows.
 */
export async function dbUpsertHandle(
  wallet: string,
  handle: string,
  txSignature?: string | null
): Promise<{ ok: true; handle: string } | { ok: false; taken: true }> {
  await ensureSchema();
  const sql = getSql();
  try {
    await sql`
      INSERT INTO handles (wallet, handle, tx_signature, updated_at)
      VALUES (${wallet}, ${handle}, ${txSignature ?? null}, NOW())
      ON CONFLICT (wallet) DO UPDATE
        SET handle = EXCLUDED.handle,
            tx_signature = COALESCE(EXCLUDED.tx_signature, handles.tx_signature),
            updated_at = NOW()
    `;
    return { ok: true, handle };
  } catch (err) {
    const code = (err as { code?: string })?.code;
    const msg = err instanceof Error ? err.message : "";
    if (code === "23505" || /duplicate key|unique constraint/i.test(msg)) {
      return { ok: false, taken: true };
    }
    throw err;
  }
}

/** Safely imports existing on-chain SPL Memo handles into Neon without overwriting newer DB rows. */
export async function dbBackfillHandles(byWallet: Record<string, string>): Promise<void> {
  const entries = Object.entries(byWallet);
  if (entries.length === 0) return;
  await ensureSchema();
  const sql = getSql();
  for (const [wallet, handle] of entries) {
    await sql`
      INSERT INTO handles (wallet, handle)
      VALUES (${wallet}, ${handle})
      ON CONFLICT DO NOTHING
    `.catch(() => undefined);
  }
}

export async function dbFetchCommunityApprovals(): Promise<Map<string, boolean>> {
  await ensureSchema();
  const sql = getSql();
  const rows = (await sql`SELECT market_pda, approved FROM community_approvals`) as {
    market_pda: string;
    approved: boolean;
  }[];
  const map = new Map<string, boolean>();
  for (const r of rows) {
    map.set(r.market_pda, Boolean(r.approved));
  }
  return map;
}

/** Safely imports discovered on-chain approvals into Neon without overwriting newer DB rows. */
async function dbBackfillCommunityApprovals(entries: [string, boolean][]): Promise<void> {
  if (entries.length === 0) return;
  await ensureSchema();
  const sql = getSql();
  for (const [marketPda, approved] of entries) {
    await sql`
      INSERT INTO community_approvals (market_pda, approved)
      VALUES (${marketPda}, ${approved})
      ON CONFLICT DO NOTHING
    `.catch(() => undefined);
  }
}

/**
 * Server-only helper that merges on-chain SPL Memo approvals with Neon Postgres
 * `community_approvals` (Neon overrides when connected so approvals reflect instantaneously,
 * and on-chain approvals not yet in Neon are auto-backfilled once discovered).
 */
export async function fetchMergedCommunityApprovals(
  connection: import("@solana/web3.js").Connection,
  keeperPubkey: import("@solana/web3.js").PublicKey,
  force = false
): Promise<Map<string, boolean>> {
  const { fetchCommunityApprovals } = await import("./community-markets");
  const dbEnabled = isDbConfigured();
  const [onChain, dbMap] = await Promise.all([
    fetchCommunityApprovals(connection, keeperPubkey, force).catch(() => new Map<string, boolean>()),
    dbEnabled ? dbFetchCommunityApprovals().catch(() => null) : Promise.resolve(null),
  ]);
  if (dbEnabled && dbMap) {
    const missing: [string, boolean][] = [];
    for (const [pda, approved] of onChain) {
      if (!dbMap.has(pda)) missing.push([pda, approved]);
    }
    if (missing.length > 0) {
      void dbBackfillCommunityApprovals(missing).catch(() => undefined);
    }
  }
  const merged = new Map<string, boolean>(onChain);
  if (dbMap) {
    for (const [pda, approved] of dbMap) {
      merged.set(pda, approved);
    }
  }
  return merged;
}

export async function dbUpsertCommunityApproval(
  marketPda: string,
  approved: boolean,
  memoSignature?: string | null
): Promise<void> {
  await ensureSchema();
  const sql = getSql();
  await sql`
    INSERT INTO community_approvals (market_pda, approved, memo_signature, updated_at)
    VALUES (${marketPda}, ${approved}, ${memoSignature ?? null}, NOW())
    ON CONFLICT (market_pda) DO UPDATE
      SET approved = EXCLUDED.approved,
          memo_signature = COALESCE(EXCLUDED.memo_signature, community_approvals.memo_signature),
          updated_at = NOW()
  `;
}

export interface DbAdminActivityRow {
  at: number;
  action: string;
  ok: boolean;
  text: string;
}

export async function dbInsertAdminActivity(action: string, ok: boolean, summary: string): Promise<void> {
  if (!isDbConfigured()) return;
  try {
    await ensureSchema();
    const sql = getSql();
    await sql`
      INSERT INTO admin_activity (action, ok, summary)
      VALUES (${action.slice(0, 120)}, ${ok}, ${summary.slice(0, 1500)})
    `;
  } catch {
    // Logging must never break an operator action.
  }
}

export async function dbFetchAdminActivity(limit = 40): Promise<DbAdminActivityRow[]> {
  if (!isDbConfigured()) return [];
  try {
    await ensureSchema();
    const sql = getSql();
    const rows = (await sql`
      SELECT action, ok, summary, EXTRACT(EPOCH FROM created_at) * 1000 AS at_ms
      FROM admin_activity
      ORDER BY id DESC
      LIMIT ${limit}
    `) as { action: string; ok: boolean; summary: string; at_ms: number | string }[];
    return rows.map((r) => ({
      at: Math.round(Number(r.at_ms)),
      action: r.action,
      ok: Boolean(r.ok),
      text: r.summary,
    }));
  } catch {
    return [];
  }
}
