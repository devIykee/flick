import {
  ComputeBudgetProgram,
  Connection,
  PublicKey,
  Transaction,
} from "@solana/web3.js";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import {
  DEVNET_USDC_MINT,
  PM_AMM_PROGRAM_ID,
  buildClosePositionIx,
  buildOpenPositionIx,
  buildPredictionSwipeIx,
  createReadOnlyPmAmmClient,
} from "@flick/sdk";
import type { FlickWalletContextValue } from "@/components/WalletProvider";

/** Compute unit budget for 2 idempotent ATA creations + pm-AMM fixed-point Newton swap (1M CU). */
const PM_AMM_COMPUTE_UNITS = 1_000_000;

/**
 * Returns the Solana Devnet Explorer URL for a transaction signature.
 */
export function devnetExplorerTxUrl(signature: string): string {
  return `https://explorer.solana.com/tx/${signature}?cluster=devnet`;
}

/**
 * Executes a silent, single-flick perp swipe on Solana devnet via `flick_perps::open_position`.
 */
export async function executePerpSwipe(params: {
  wallet: FlickWalletContextValue;
  marketId: number;
  isLong: boolean;
  collateralUsd: number;
  leverage: number;
  pythPriceAccount: PublicKey;
}): Promise<string> {
  if (!params.wallet.publicKey) {
    throw new Error("wallet not ready");
  }
  const ix = buildOpenPositionIx({
    trader: params.wallet.publicKey,
    marketId: params.marketId,
    isLong: params.isLong,
    collateralUsd: params.collateralUsd,
    leverage: params.leverage,
    pythPriceAccount: params.pythPriceAccount,
  });
  return params.wallet.signAndSend(new Transaction().add(ix));
}

/**
 * Executes a silent perp close on Solana devnet via `flick_perps::close_position`.
 */
export async function closePerpPosition(params: {
  wallet: FlickWalletContextValue;
  marketId: number;
  pythPriceAccount: PublicKey;
}): Promise<string> {
  if (!params.wallet.publicKey) {
    throw new Error("wallet not ready");
  }
  const ix = buildClosePositionIx({
    trader: params.wallet.publicKey,
    marketId: params.marketId,
    pythPriceAccount: params.pythPriceAccount,
  });
  return params.wallet.signAndSend(new Transaction().add(ix));
}

/**
 * Executes a silent, single-flick prediction swipe on Solana devnet via `$PREDICT` pm-AMM.
 * Prepends 400k CU budget + idempotent YES/NO ATA creation so brand-new auto-generated
 * wallets succeed on their very first prediction swipe.
 */
export async function executePredictionSwipe(params: {
  connection: Connection;
  wallet: FlickWalletContextValue;
  marketPda: PublicKey;
  side: "yes" | "no";
  stakeUsd: number;
  minOutputMicro?: number;
}): Promise<string> {
  if (!params.wallet.publicKey) {
    throw new Error("wallet not ready");
  }
  const signer = params.wallet.publicKey;
  const pmClient = await createReadOnlyPmAmmClient(
    params.connection,
    PM_AMM_PROGRAM_ID,
    DEVNET_USDC_MINT
  );

  const yesMint = pmClient.yesMint(params.marketPda);
  const noMint = pmClient.noMint(params.marketPda);
  const userYesAta = getAssociatedTokenAddressSync(yesMint, signer);
  const userNoAta = getAssociatedTokenAddressSync(noMint, signer);

  const swapIx = await buildPredictionSwipeIx(
    pmClient,
    signer,
    params.marketPda,
    params.side,
    params.stakeUsd,
    params.minOutputMicro ?? 0
  );

  const tx = new Transaction().add(
    ComputeBudgetProgram.setComputeUnitLimit({ units: PM_AMM_COMPUTE_UNITS }),
    createAssociatedTokenAccountIdempotentInstruction(signer, userYesAta, signer, yesMint),
    createAssociatedTokenAccountIdempotentInstruction(signer, userNoAta, signer, noMint),
    swapIx
  );
  return params.wallet.signAndSend(tx);
}

/** Unified position row shape for the Positions Sheet (perps + predictions). */
export interface OpenPositionItem {
  id: string;
  kind: "perp" | "predict";
  title: string;
  side: "long" | "short" | "yes" | "no";
  sizeUsd: number;
  pnlUsd: number;
  /** Perp fields */
  marketId?: number;
  leverage?: number;
  entryPriceUsd?: number;
  /** Prediction fields */
  pmAmmMarketPda?: string;
  resolved?: boolean;
  canClaim?: boolean;
}

/**
 * Fetches all open `flick_perps` positions for `owner` across SOL (0), BTC (1), ETH (2)
 * directly from Solana devnet PDAs.
 */
export async function fetchOpenPerpPositions(
  connection: Connection,
  owner: PublicKey,
  livePricesUsd: Record<"SOL" | "BTC" | "ETH", number>
): Promise<OpenPositionItem[]> {
  const {
    DEFAULT_FLICK_PERPS_PROGRAM_ID,
    USDC_PRECISION,
    computeUnrealizedPnl1e6,
    getMarketPda,
    getPositionPda,
  } = await import("@flick/sdk");

  const defs: Array<{ id: number; sym: "SOL" | "BTC" | "ETH" }> = [
    { id: 0, sym: "SOL" },
    { id: 1, sym: "BTC" },
    { id: 2, sym: "ETH" },
  ];

  const posPdas = defs.map((d) => {
    const [mPda] = getMarketPda(d.id, DEFAULT_FLICK_PERPS_PROGRAM_ID);
    const [pPda] = getPositionPda(mPda, owner, DEFAULT_FLICK_PERPS_PROGRAM_ID);
    return pPda;
  });

  const infos = await connection.getMultipleAccountsInfo(posPdas);
  const out: OpenPositionItem[] = [];

  infos.forEach((info, i) => {
    const def = defs[i];
    if (!def || !info || info.data.length < 114) return;
    const d = info.data;
    // Position layout: 8 disc + 32 owner + 32 market + 1 is_long + 8 collateral + 8 size_notional + 1 leverage + 8 entry_price
    const isLong = d[72] === 1;
    const sizeNotional1e6 = d.readBigUInt64LE(81);
    const leverage = d[89];
    const entryPrice1e6 = d.readBigUInt64LE(90);
    const sym = def.sym;
    const curPrice1e6 = BigInt(Math.round((livePricesUsd[sym] || 0) * USDC_PRECISION));
    const pnl1e6 =
      curPrice1e6 > 0n
        ? computeUnrealizedPnl1e6(sizeNotional1e6, entryPrice1e6, curPrice1e6, isLong)
        : 0n;

    out.push({
      id: `perp-${def.id}`,
      kind: "perp",
      title: sym,
      side: isLong ? "long" : "short",
      sizeUsd: Number(sizeNotional1e6) / USDC_PRECISION,
      pnlUsd: Number(pnl1e6) / USDC_PRECISION,
      marketId: def.id,
      leverage,
      entryPriceUsd: Number(entryPrice1e6) / USDC_PRECISION,
    });
  });

  return out;
}

/**
 * Claims winning USDC from a resolved `$PREDICT` pm-AMM market (1 winning token = 1 USDC).
 */
export async function claimPredictionWinnings(params: {
  connection: Connection;
  wallet: FlickWalletContextValue;
  marketPda: PublicKey;
  amountMicro: number;
}): Promise<string> {
  if (!params.wallet.publicKey) {
    throw new Error("wallet not ready");
  }
  const pmClient = await createReadOnlyPmAmmClient(
    params.connection,
    PM_AMM_PROGRAM_ID,
    DEVNET_USDC_MINT
  );
  const ix = await pmClient.ix.claimWinnings({
    signer: params.wallet.publicKey,
    market: params.marketPda,
    amount: params.amountMicro,
  });
  return params.wallet.signAndSend(
    new Transaction().add(
      ComputeBudgetProgram.setComputeUnitLimit({ units: PM_AMM_COMPUTE_UNITS }),
      ix
    )
  );
}

/**
 * Fetches all `$PREDICT` pm-AMM prediction positions held by `owner` across Flick's devnet markets,
 * including whether each market is resolved and eligible for `"claim"`.
 */
export async function fetchOpenPredictionPositions(
  connection: Connection,
  owner: PublicKey
): Promise<OpenPositionItem[]> {
  const { USDC_PRECISION } = await import("@flick/sdk");
  const pmClient = await createReadOnlyPmAmmClient(
    connection,
    PM_AMM_PROGRAM_ID,
    DEVNET_USDC_MINT
  );
  const filters = [
    { memcmp: { offset: 48, bytes: DEVNET_USDC_MINT.toBase58() } },
  ] as unknown as Parameters<typeof pmClient.accounts.market.all>[0];
  const allMarkets = await pmClient.accounts.market.all(filters);
  const flickMarkets = allMarkets.filter((m) =>
    m.account.collateralMint.equals(DEVNET_USDC_MINT)
  );
  if (flickMarkets.length === 0) return [];

  const ataKeys: PublicKey[] = [];
  for (const m of flickMarkets) {
    ataKeys.push(getAssociatedTokenAddressSync(pmClient.yesMint(m.publicKey), owner));
    ataKeys.push(getAssociatedTokenAddressSync(pmClient.noMint(m.publicKey), owner));
  }

  const infos: (Awaited<ReturnType<Connection["getMultipleAccountsInfo"]>>[number] | null)[] = [];
  for (let i = 0; i < ataKeys.length; i += 100) {
    const slice = ataKeys.slice(i, i + 100);
    const chunk = await connection.getMultipleAccountsInfo(slice).catch(() => slice.map(() => null));
    infos.push(...chunk);
  }
  const out: OpenPositionItem[] = [];

  flickMarkets.forEach((m, idx) => {
    const yesInfo = infos[idx * 2];
    const noInfo = infos[idx * 2 + 1];
    // SPL TokenAccount amount is u64 LE at byte offset 64.
    const yesRaw = yesInfo && yesInfo.data.length >= 72 ? Number(yesInfo.data.readBigUInt64LE(64)) : 0;
    const noRaw = noInfo && noInfo.data.length >= 72 ? Number(noInfo.data.readBigUInt64LE(64)) : 0;
    const decodedName = Array.isArray(m.account.name)
      ? Buffer.from(m.account.name).toString("utf8").replace(/\0+$/, "").trim()
      : String(m.account.name ?? "").trim();
    const resolved = Boolean(m.account.resolved);
    // winningSide: 1 = Yes, 2 = No (or enum object depending on Anchor decode)
    const ws = m.account.winningSide as unknown;
    const yesWon = ws === 1 || (typeof ws === "object" && ws !== null && "yes" in ws);
    const noWon = ws === 2 || (typeof ws === "object" && ws !== null && "no" in ws);

    if (yesRaw > 0) {
      out.push({
        id: `pred-yes-${m.publicKey.toBase58().slice(0, 8)}`,
        kind: "predict",
        title: decodedName || m.publicKey.toBase58().slice(0, 8),
        side: "yes",
        sizeUsd: yesRaw / USDC_PRECISION,
        pnlUsd: resolved ? (yesWon ? yesRaw / USDC_PRECISION : 0) : 0,
        pmAmmMarketPda: m.publicKey.toBase58(),
        resolved,
        canClaim: resolved && yesWon,
      });
    }
    if (noRaw > 0) {
      out.push({
        id: `pred-no-${m.publicKey.toBase58().slice(0, 8)}`,
        kind: "predict",
        title: decodedName || m.publicKey.toBase58().slice(0, 8),
        side: "no",
        sizeUsd: noRaw / USDC_PRECISION,
        pnlUsd: resolved ? (noWon ? noRaw / USDC_PRECISION : 0) : 0,
        pmAmmMarketPda: m.publicKey.toBase58(),
        resolved,
        canClaim: resolved && noWon,
      });
    }
  });

  return out;
}


