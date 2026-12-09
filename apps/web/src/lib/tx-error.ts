import type { SlippageBps, Speed } from "@/components/settings-provider";

export type TxDomain = "perp" | "prediction" | "resolver" | "create" | "memo" | "sweep" | "generic";

export type TxFixKind =
  | "fund_usdc"
  | "fund_sol"
  | "bump_slippage"
  | "refresh_oracle"
  | "reduce_size"
  | "close_full"
  | "boost_speed"
  | "refresh_feed"
  | "check_tx"
  | "retry";

export interface TxDiagnosis {
  /** Short, plain-English explanation of WHY the transaction failed. */
  title: string;
  /** Concise 1-line detail explaining what happened or what the fix button does. */
  detail?: string;
  /** Automated fix strategy executed when the user taps the action button. */
  fixKind: TxFixKind;
  /** Crisp CTA label rendered on the toast / banner button. */
  actionLabel: string;
  /** Suggested next slippage tier when fixKind === "bump_slippage". */
  nextSlippageBps?: SlippageBps;
  /** Suggested next priority-fee tier when fixKind === "boost_speed". */
  nextSpeed?: Speed;
  /** Suggested smaller USD size when fixKind === "reduce_size". */
  suggestedSizeUsd?: number;
  /** Broadcast tx signature when fixKind === "check_tx". */
  signature?: string;
}

export interface TxErrorContext {
  domain: TxDomain;
  /** Current trade/seed USD amount (used to propose a smaller size on cap/liquidity errors). */
  sizeUsd?: number;
  /** True when reducing the trade size is a valid fix (e.g., opening a perp or buying shares). */
  canReduceSize?: boolean;
  /** True when a partial close can offer a 1-tap full close instead. */
  canCloseFull?: boolean;
  /** Current slippage setting in bps (50 | 100 | 200 | 500). */
  slippageBps?: SlippageBps;
  /** Current priority-fee speed tier. */
  speed?: Speed;
  /** User's current known SOL balance (helps distinguish SOL rent vs USDC shortage on 0x1). */
  solBalance?: number;
  /** User's current known USDC balance. */
  usdcBalance?: number;
  /** Fallback headline if the error is unrecognized. */
  fallbackTitle?: string;
}

const SLIPPAGE_LADDER: readonly SlippageBps[] = [50, 100, 200, 500];
const NEXT_SPEED: Partial<Record<Speed, Speed>> = {
  normal: "fast",
  fast: "turbo",
};

const FLICK_PERPS_PID = "Dx3TxSdKjXDdBHoizKcLd68WipozJJjZmG6rzmVHe4Rn";
const PM_AMM_PID = "GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y";
const FLICK_RESOLVER_PID = "8Vy8RbpiB43MSSsg38ekXz9FH7GnaBjv5TVoMiH9UzDj";
const TOKEN_PID = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";

/** Extracts full searchable text from any Error, SendTransactionError, or thrown value. */
function collectErrorText(err: unknown): string {
  const parts: string[] = [];
  if (err instanceof Error) {
    parts.push(err.message);
    const rec = err as unknown as { transactionMessage?: unknown; logs?: unknown; transactionLogs?: unknown };
    if (typeof rec.transactionMessage === "string") parts.push(rec.transactionMessage);
    if (Array.isArray(rec.logs)) parts.push(rec.logs.filter((l): l is string => typeof l === "string").join("\n"));
    if (Array.isArray(rec.transactionLogs)) {
      parts.push(rec.transactionLogs.filter((l): l is string => typeof l === "string").join("\n"));
    }
  } else if (typeof err === "string") {
    parts.push(err);
  } else {
    try {
      parts.push(JSON.stringify(err));
    } catch {
      parts.push(String(err));
    }
  }
  return parts.join("\n");
}

/** Parses custom program error numbers from hex (`0x1777`), Anchor logs (`Error Number: 6007`), or JSON (`"Custom":6007`). */
function parseCustomErrorCode(text: string): number | null {
  const hex = text.match(/custom program error:\s*0x([0-9a-f]+)/i);
  if (hex?.[1]) return Number.parseInt(hex[1], 16);
  const anchorNum = text.match(/Error Number:\s*(\d+)/i);
  if (anchorNum?.[1]) return Number.parseInt(anchorNum[1], 10);
  const jsonCustom = text.match(/"Custom"\s*:\s*(\d+)/);
  if (jsonCustom?.[1]) return Number.parseInt(jsonCustom[1], 10);
  return null;
}

/** Detects which program failed from simulation logs when available, preventing cross-program code collisions. */
function detectFailedProgram(text: string): "perp" | "prediction" | "resolver" | "token" | null {
  const failedLine = text.match(/Program ([1-9A-HJ-NP-Za-km-z]{32,44}) failed:/);
  const pid = failedLine?.[1];
  if (pid === FLICK_PERPS_PID) return "perp";
  if (pid === PM_AMM_PID) return "prediction";
  if (pid === FLICK_RESOLVER_PID) return "resolver";
  if (pid === TOKEN_PID) return "token";
  return null;
}

function formatSlippagePct(bps: number): string {
  const pct = bps / 100;
  return Number.isInteger(pct) ? `${pct}%` : `${pct.toFixed(1)}%`;
}

function computeHalfSize(sizeUsd: number | undefined): number | null {
  if (!sizeUsd || !Number.isFinite(sizeUsd) || sizeUsd <= 5) return null;
  const half = Math.max(5, Math.floor(sizeUsd / 2));
  return half < sizeUsd ? half : null;
}

/**
 * Turns any raw Solana / Anchor / pm-AMM / Pyth / RPC error into a plain-English explanation
 * and a concrete 1-tap fix action so the user always knows WHY a transaction failed and can
 * resolve it with a single tap.
 */
export function diagnoseTxError(err: unknown, ctx: TxErrorContext): TxDiagnosis {
  const text = collectErrorText(err);
  const code = parseCustomErrorCode(text);
  const logProgram = detectFailedProgram(text);
  const effectiveDomain: TxDomain | "token" = logProgram ?? ctx.domain;

  // 1. Sent to RPC, still confirming after 45 s polling window.
  if (/not confirmed yet/i.test(text)) {
    const pendingSig = text.match(/not confirmed yet:\s*([1-9A-HJ-NP-Za-km-z]{32,100})/);
    return {
      title: "Still confirming on Solana",
      detail: "Sent to devnet — check explorer or refresh.",
      fixKind: "check_tx",
      actionLabel: "Refresh",
      signature: pendingSig?.[1],
    };
  }

  // 2. SOL gas or rent shortage (checked before generic 0x1 token balance error).
  if (
    /insufficient lamports|insufficient funds for rent|Attempt to debit an account but found no record|AccountNotFound|need devnet SOL/i.test(
      text
    )
  ) {
    return {
      title: "Not enough SOL for network fees",
      detail: "Claim free devnet SOL and retry.",
      fixKind: "fund_sol",
      actionLabel: "Get SOL",
    };
  }

  // 3. Token / USDC balance shortage (SPL Token 0x1, pm-AMM 6006 InsufficientBalance, or explicit message).
  const isSplInsufficient =
    (code === 1 && (effectiveDomain === "token" || !logProgram)) ||
    /insufficient funds/i.test(text) ||
    ((effectiveDomain === "prediction" || effectiveDomain === "create") && code === 6006) ||
    /InsufficientBalance/i.test(text);
  if (isSplInsufficient) {
    // Memo / sweep transactions only spend SOL, never USDC.
    if (ctx.domain === "memo" || ctx.domain === "sweep" || (ctx.solBalance !== undefined && ctx.solBalance < 0.002)) {
      return {
        title: "Not enough SOL for network fees",
        detail: "Claim free devnet SOL and retry.",
        fixKind: "fund_sol",
        actionLabel: "Get SOL",
      };
    }
    return {
      title: "Not enough USDC for this trade",
      detail: "Claim $500 free devnet USDC and retry.",
      fixKind: "fund_usdc",
      actionLabel: "Get $500",
    };
  }

  // 4. `flick_perps` program errors (codes 6000..6019).
  if (effectiveDomain === "perp") {
    if (code === 6007 || /OraclePriceStale|price is updating/i.test(text)) {
      return {
        title: "On-chain oracle price is stale",
        detail: "Push a fresh Pyth update and retry.",
        fixKind: "refresh_oracle",
        actionLabel: "Refresh & Retry",
      };
    }
    if (code === 6008 || /OracleConfidenceTooWide/i.test(text)) {
      return {
        title: "Oracle price spread is too wide",
        detail: "Pyth confidence > 1% — refresh and retry.",
        fixKind: "refresh_oracle",
        actionLabel: "Refresh & Retry",
      };
    }
    if (code === 6003 || /OpenInterestCapExceeded/i.test(text)) {
      const smaller = ctx.canReduceSize ? computeHalfSize(ctx.sizeUsd) : null;
      return smaller
        ? {
            title: "Market hit its open-interest cap",
            detail: `Try a smaller $${smaller} size instead.`,
            fixKind: "reduce_size",
            actionLabel: `Try $${smaller}`,
            suggestedSizeUsd: smaller,
          }
        : {
            title: "Market hit its open-interest cap",
            detail: "Pool exposure is maxed out right now.",
            fixKind: "retry",
            actionLabel: "Retry",
          };
    }
    if (code === 6013 || /InsufficientPoolLiquidity/i.test(text)) {
      const smaller = ctx.canReduceSize ? computeHalfSize(ctx.sizeUsd) : null;
      return smaller
        ? {
            title: "Not enough pool liquidity",
            detail: `Try a smaller $${smaller} trade size.`,
            fixKind: "reduce_size",
            actionLabel: `Try $${smaller}`,
            suggestedSizeUsd: smaller,
          }
        : {
            title: "Pool can't cover that payout yet",
            detail: "Pool liquidity is temporarily tight.",
            fixKind: "retry",
            actionLabel: "Retry",
          };
    }
    if (code === 6012 || /MarketPaused/i.test(text)) {
      return {
        title: "This perp market is paused",
        detail: "Trading is temporarily paused on-chain.",
        fixKind: "refresh_feed",
        actionLabel: "Refresh",
      };
    }
    if (code === 6015 || /PositionWouldBeUnhealthy/i.test(text)) {
      return ctx.canCloseFull
        ? {
            title: "Partial close leaves too little margin",
            detail: "Close the full position instead.",
            fixKind: "close_full",
            actionLabel: "Close 100%",
          }
        : {
            title: "Position would be below margin",
            detail: "Try closing 100% of the position.",
            fixKind: "refresh_feed",
            actionLabel: "Refresh",
          };
    }
    if (code === 6016 || /InvalidTriggerPrices/i.test(text)) {
      return {
        title: "Invalid TP / SL trigger prices",
        detail: "TP and SL must be on opposite sides of entry.",
        fixKind: "retry",
        actionLabel: "Retry",
      };
    }
    if (code === 6017 || /TriggerNotReached/i.test(text)) {
      return {
        title: "Trigger price hasn't been reached",
        detail: "Price moved back before execution.",
        fixKind: "refresh_feed",
        actionLabel: "Refresh",
      };
    }
    if (code === 6018 || /StaleTrigger/i.test(text)) {
      return {
        title: "TP / SL order is stale",
        detail: "Position changed since this trigger was set.",
        fixKind: "refresh_feed",
        actionLabel: "Refresh",
      };
    }
    if (code === 6001 || /InvalidLeverage/i.test(text)) {
      return {
        title: "Leverage must be 1x–10x",
        detail: "Adjust leverage and retry.",
        fixKind: "retry",
        actionLabel: "Retry",
      };
    }
  }

  // 5. `$PREDICT` pm-AMM program errors (codes 6000..6016) — disambiguated from `flick_perps`!
  if (effectiveDomain === "prediction" || effectiveDomain === "create") {
    if (code === 6005 || code === 6007 || /SlippageExceeded|InsufficientOutput|slippage/i.test(text)) {
      const currentBps = ctx.slippageBps ?? 100;
      const nextBps = SLIPPAGE_LADDER.find((b) => b > currentBps);
      if (nextBps) {
        const nextPct = formatSlippagePct(nextBps);
        return {
          title: `Odds moved past your ${formatSlippagePct(currentBps)} slippage`,
          detail: `Raise slippage to ${nextPct} and re-quote.`,
          fixKind: "bump_slippage",
          actionLabel: `Use ${nextPct} & Retry`,
          nextSlippageBps: nextBps,
        };
      }
      return {
        title: "Odds moved sharply mid-trade",
        detail: "Re-quote at the latest pool price.",
        fixKind: "retry",
        actionLabel: "Re-quote & Retry",
      };
    }
    if (code === 6002 || /MarketExpired/i.test(text)) {
      return {
        title: "This market has already ended",
        detail: "Trading closed at expiry.",
        fixKind: "refresh_feed",
        actionLabel: "Refresh Feed",
      };
    }
    if (code === 6000 || /MarketAlreadyResolved/i.test(text)) {
      return {
        title: "Market is already resolved",
        detail: "Refresh to see the settled outcome.",
        fixKind: "refresh_feed",
        actionLabel: "Refresh",
      };
    }
    if (code === 6001 || /MarketNotResolved/i.test(text)) {
      return {
        title: "Market hasn't settled yet",
        detail: "Claims unlock once the outcome resolves.",
        fixKind: "refresh_feed",
        actionLabel: "Refresh",
      };
    }
    if (code === 6003 || /MarketNotExpired/i.test(text)) {
      return {
        title: "Market hasn't ended yet",
        detail: "Resolution unlocks after expiry.",
        fixKind: "refresh_feed",
        actionLabel: "Refresh",
      };
    }
    if (code === 6004 || code === 6015 || /InsufficientLiquidity|InsufficientVault/i.test(text)) {
      const smaller = ctx.canReduceSize ? computeHalfSize(ctx.sizeUsd) : null;
      return smaller
        ? {
            title: "Pool liquidity is too low",
            detail: `Try a smaller $${smaller} order.`,
            fixKind: "reduce_size",
            actionLabel: `Try $${smaller}`,
            suggestedSizeUsd: smaller,
          }
        : {
            title: "Pool liquidity is too low",
            detail: "Not enough depth for this order right now.",
            fixKind: "retry",
            actionLabel: "Retry",
          };
    }
    if (code === 6008 || /Unauthorized/i.test(text)) {
      return {
        title: "Only the market creator can do this",
        detail: "Switch to the creator wallet to resolve.",
        fixKind: "refresh_feed",
        actionLabel: "Refresh",
      };
    }
    if (code === 6009 || /InvalidPrice/i.test(text)) {
      return {
        title: "Opening odds must be 1%–99%",
        detail: "Adjust the opening probability and retry.",
        fixKind: "retry",
        actionLabel: "Retry",
      };
    }
    if (code === 6012 || /InvalidDuration/i.test(text)) {
      return {
        title: "Market end time is too soon",
        detail: "Pick an expiry further in the future.",
        fixKind: "retry",
        actionLabel: "Retry",
      };
    }
    if (code === 6013 || /InvalidBudget/i.test(text)) {
      return {
        title: "Invalid amount for this market",
        detail: "Check the amount and try again.",
        fixKind: "retry",
        actionLabel: "Retry",
      };
    }
    if (code === 6014 || /InvalidWinningMint/i.test(text)) {
      return {
        title: "No winning shares to claim",
        detail: "Refresh positions to sync settled outcomes.",
        fixKind: "refresh_feed",
        actionLabel: "Refresh",
      };
    }
    if (code === 6016 || /InvalidName/i.test(text)) {
      return {
        title: "Question exceeds 64-byte limit",
        detail: "Shorten the question slightly and retry.",
        fixKind: "retry",
        actionLabel: "Retry",
      };
    }
  }

  // 6. `flick_resolver` program errors (Mode A Pyth market creation & resolution).
  if (effectiveDomain === "resolver") {
    if (code === 6009 || code === 6010 || /OraclePriceStale|OracleConfidenceTooWide|price is updating/i.test(text)) {
      return {
        title: "On-chain oracle price is stale",
        detail: "Push a fresh Pyth update and retry.",
        fixKind: "refresh_oracle",
        actionLabel: "Refresh & Retry",
      };
    }
    if (code === 6002 || /AlreadyResolved/i.test(text)) {
      return {
        title: "Market is already resolved",
        detail: "Refresh to see the settled outcome.",
        fixKind: "refresh_feed",
        actionLabel: "Refresh",
      };
    }
    if (code === 6003 || /MarketNotExpired/i.test(text)) {
      return {
        title: "Market hasn't ended yet",
        detail: "Resolution unlocks right after expiry.",
        fixKind: "refresh_feed",
        actionLabel: "Refresh",
      };
    }
    if (code === 6001 || /InvalidExpiry/i.test(text)) {
      return {
        title: "Expiry time has already passed",
        detail: "Pick a later deadline and retry.",
        fixKind: "retry",
        actionLabel: "Retry",
      };
    }
  }

  // 7. Generic oracle stale message even if domain wasn't flagged as perp.
  if (/price is updating|OraclePriceStale/i.test(text)) {
    return {
      title: "On-chain oracle price is stale",
      detail: "Push a fresh Pyth update and retry.",
      fixKind: "refresh_oracle",
      actionLabel: "Refresh & Retry",
    };
  }

  // 8. Blockhash expired / Solana congestion -> offer 1-tap priority fee boost!
  if (/expired before confirmation|Blockhash not found|block height exceeded|TransactionExpired/i.test(text)) {
    const nextSpeed = ctx.speed ? NEXT_SPEED[ctx.speed] : "fast";
    if (nextSpeed) {
      return {
        title: "Network congested — tx expired",
        detail: `Boost priority fee to ${nextSpeed} and resend.`,
        fixKind: "boost_speed",
        actionLabel: "Boost & Retry",
        nextSpeed,
      };
    }
    return {
      title: "Network congested — tx expired",
      detail: "Resend with a fresh blockhash.",
      fixKind: "retry",
      actionLabel: "Retry",
    };
  }

  // 9. Faucet rate limit, RPC rate limit, or network interruption.
  if (/faucet rate limit/i.test(text)) {
    return {
      title: "Faucet limit reached",
      detail: "Too many faucet requests — try again shortly.",
      fixKind: "retry",
      actionLabel: "Retry",
    };
  }
  if (/429|Too Many Requests/i.test(text)) {
    return {
      title: "Solana devnet RPC is busy",
      detail: "Rate-limited — tap to retry cleanly.",
      fixKind: "retry",
      actionLabel: "Retry",
    };
  }
  if (/Failed to fetch|NetworkError|fetch failed|ECONNRESET|timed out|offline/i.test(text)) {
    return {
      title: "Connection interrupted",
      detail: "Check your internet and tap to retry.",
      fixKind: "retry",
      actionLabel: "Retry",
    };
  }

  // 10. Compute budget exhausted.
  if (/exceeded CUs meter|Computational budget exceeded/i.test(text)) {
    return {
      title: "Transaction exceeded compute limit",
      detail: "Pool state shifted — retry cleanly.",
      fixKind: "retry",
      actionLabel: "Retry",
    };
  }

  // 11. Wallet security guard / vault / already-cleared states.
  if (/blocked unauthorized/i.test(text)) {
    return {
      title: "Blocked by wallet security guard",
      detail: "Unexpected instruction rejected.",
      fixKind: "refresh_feed",
      actionLabel: "Refresh",
    };
  }
  if (/wallet not ready/i.test(text)) {
    return {
      title: "Wallet is still initializing",
      detail: "Tap to retry now.",
      fixKind: "retry",
      actionLabel: "Retry",
    };
  }
  if (/nothing to clear|no resolved lost positions/i.test(text)) {
    return {
      title: "Already cleared on-chain",
      detail: "Refreshing your positions.",
      fixKind: "refresh_feed",
      actionLabel: "Refresh",
    };
  }

  // 12. Clean fallback — extract an Anchor Error Message if present, never dump raw JSON soup.
  const anchorMsg = text.match(/Error Message:\s*([^\n.]+)/i)?.[1]?.trim();
  if (anchorMsg && anchorMsg.length <= 90) {
    return {
      title: anchorMsg,
      detail: "Tap to retry.",
      fixKind: "retry",
      actionLabel: "Retry",
    };
  }

  const firstLine = (err instanceof Error ? err.message : String(err)).split("\n")[0]?.trim() ?? "";
  const isCleanHumanMessage =
    firstLine.length > 0 &&
    firstLine.length <= 72 &&
    !/[{[\]}]|0x[0-9a-f]+|InstructionError|Simulation failed|SendTransactionError/i.test(firstLine);

  return {
    title: isCleanHumanMessage ? firstLine : (ctx.fallbackTitle ?? "Transaction failed"),
    detail: isCleanHumanMessage ? undefined : "Solana rejected this tx — tap to retry.",
    fixKind: "retry",
    actionLabel: "Retry",
  };
}
